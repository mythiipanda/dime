import csv
from datetime import datetime, timedelta
from io import BytesIO, StringIO
import json
import math
import posixpath
import re
import sys
from zipfile import ZipFile

from lxml import etree


def cell_position(address: str) -> tuple[int, int]:
    match = re.fullmatch(r"([A-Z]{1,3})([1-9]\d{0,6})", address)
    if not match:
        raise ValueError("Invalid cell address")
    column = 0
    for char in match[1]:
        column = column * 26 + ord(char) - 64
    return int(match[2]), column


def xml(book: ZipFile, path: str):
    parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False)
    root = etree.fromstring(book.read(path), parser)
    if root.getroottree().docinfo.doctype:
        raise ValueError("Doctypes are not supported")
    return root


def content(node):
    return "".join(item.text or "" for item in node.iter("{*}t"))


def read_cell(cell, strings, date_styles, date_base):
    kind = cell.get("t", "n")
    if kind == "inlineStr":
        return content(cell)
    value = cell.findtext("{*}v")
    if not value:
        if cell.find("{*}f") is not None:
            raise ValueError("Formula has no saved result")
        return None
    if kind == "s":
        index = int(value)
        if index < 0:
            raise ValueError("Invalid shared string")
        return strings[index]
    if kind == "b":
        return value == "1"
    if kind == "n":
        number = float(value)
        if not math.isfinite(number):
            raise ValueError("Invalid number")
        if int(cell.get("s", "0")) in date_styles:
            date = date_base + timedelta(days=number)
            return date.isoformat() if number % 1 else date.date().isoformat()
        return number
    return value


def workbook_grid(data: bytes, selection: str):
    with ZipFile(BytesIO(data)) as book:
        if len(book.infolist()) > 512 or sum(item.file_size for item in book.infolist()) > 8_388_608:
            raise ValueError("Workbook is too large")
        if any(name.endswith("vbaProject.bin") for name in book.namelist()):
            raise ValueError("Macros are unsupported")
        workbook = xml(book, "xl/workbook.xml")
        sheets = [s for s in workbook.iter("{*}sheet") if s.get("state", "visible") == "visible"]
        name, _, area = selection.rpartition("!")
        if not name:
            name, area = selection, ""
        sheet = next(s for s in sheets if not name or s.get("name") == name)
        rel_id = next(val for attr, val in sheet.attrib.items() if attr.endswith("}id"))
        rels = xml(book, "xl/_rels/workbook.xml.rels")
        ref = next(rel for rel in rels if rel.get("Id") == rel_id and rel.get("TargetMode") != "External")
        path = posixpath.normpath(posixpath.join("xl", ref.get("Target"))).lstrip("/")
        if not re.fullmatch(r"xl/worksheets/[^/]+\.xml", path):
            raise ValueError("Invalid worksheet path")
        start_row, start_col, end_row, end_col = 1, 1, 1001, 50
        if area:
            first, last = area.upper().split(":")
            start_row, start_col = cell_position(first)
            end_row, end_col = cell_position(last)
            if not (0 < end_row - start_row <= 1000 and 0 <= end_col - start_col < 50):
                raise ValueError("Invalid worksheet range")
        strings = []
        if "xl/sharedStrings.xml" in book.namelist():
            strings = [content(item) for item in xml(book, "xl/sharedStrings.xml").iter("{*}si")]
        props = workbook.find("{*}workbookPr")
        date_base = datetime(1904, 1, 1) if props is not None and props.get("date1904") in ("1", "true") else datetime(1899, 12, 30)
        date_styles = set()
        if "xl/styles.xml" in book.namelist():
            styles = xml(book, "xl/styles.xml")
            date_styles = {i for i, fmt in enumerate(styles.findall("{*}cellXfs/{*}xf"))
                           if fmt.get("numFmtId") in ("14", "15", "16", "17", "22")}
        grid = []
        size = 0
        for row in xml(book, path).iter("{*}row"):
            cells = []
            for cell in row.findall("{*}c"):
                r, c = cell_position(cell.get("r"))
                if not (start_row <= r <= end_row and start_col <= c <= end_col):
                    if not area and (cell.find("{*}v") is not None or cell.find("{*}is") is not None):
                        raise ValueError("Select a smaller range")
                    continue
                if c - start_col < len(cells):
                    raise ValueError("Invalid worksheet order")
                cells.extend([None] * (c - start_col - len(cells)))
                value = read_cell(cell, strings, date_styles, date_base)
                size += len(value) if isinstance(value, str) else 8
                if size > 524288:
                    raise ValueError("Worksheet cells too large")
                cells.append(value)
            if any(item is not None for item in cells):
                grid.append(cells)
                if len(grid) > 1001:
                    raise ValueError("Too many rows")
        return grid, sheet.get("name") + ("!" + area.upper() if area else "")


class DocumentError(ValueError):
    pass


def pdf_grid(data: bytes, selection: str):
    from pypdf import PdfReader, apply_configuration

    match = re.fullmatch(r"([1-9]\d{0,3})(?:-([1-9]\d{0,3}))?", selection)
    if selection and not match:
        raise DocumentError("Choose a page or consecutive range, such as 3 or 3-8.")
    with apply_configuration(
        jbig2dec_binary=None, maximum_declared_stream_length=524288,
        zlib_maximum_output_length=4194304, lzw_maximum_output_length=4194304,
        run_length_maximum_output_length=4194304, array_based_stream_maximum_output_length=4194304,
        stream_decoding_work_maximum_length=8388608, page_tree_maximum_page_entries=2000,
        xform_maximum_invocations_per_extraction=500,
    ):
        reader = PdfReader(BytesIO(data), strict=True, xref_stream_maximum_entries=20000,
                           xref_rebuild_maximum_entries=20000)
        if reader.is_encrypted:
            raise DocumentError("Choose a PDF without password protection.")
        pages = len(reader.pages)
        first = int(match[1]) if match else 1
        last = int(match[2] or match[1]) if match else pages
        if not 1 <= first <= last <= pages:
            raise DocumentError("Choose a page range within this PDF, starting at page 1 or later.")
        if last - first >= 20:
            raise DocumentError("Select up to 20 consecutive PDF pages.")
        grid = [["page", "part", "text"]]
        length = 0
        for number in range(first, last + 1):
            text = reader.pages[number - 1].extract_text()
            if not text.strip():
                grid.append([number, 1, None])
                continue
            length += len(text)
            if length > 32000:
                raise DocumentError("Select fewer PDF pages to stay within 32,000 characters.")
            for offset in range(0, len(text), 4000):
                grid.append([number, offset // 4000 + 1, text[offset:offset + 4000]])
        if not length:
            raise DocumentError("No selectable text on the chosen pages. Dime does not run OCR.")
        return grid, selection


def text_grid(data: bytes, markdown: bool):
    text = data.decode("utf-8-sig")
    if len(text) > 32000:
        raise DocumentError("Choose a document of up to 32,000 characters.")
    if not text.strip() or "\0" in text:
        raise DocumentError("Choose a nonempty UTF-8 document without binary data.")
    grid = [["section", "line_start", "line_end", "text"]]
    section, fence = "", ""
    for number, line in enumerate(text.splitlines(keepends=True), start=1):
        heading = None
        if markdown:
            marker = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
            if marker and not fence:
                fence = marker[1]
            elif marker and marker[1].startswith(fence) and not line[marker.end():].strip():
                fence = ""
            elif not fence:
                heading = re.match(r"^ {0,3}#{1,6}[ \t]+(.+)", line)
                if heading:
                    section = heading[1].strip()[:120]
        for offset in range(0, len(line), 4000):
            part = line[offset:offset + 4000]
            if len(grid) == 1 or heading or len(grid[-1][-1]) + len(part) > 4000:
                grid.append([section, number, number, part])
            else:
                grid[-1][2] = number
                grid[-1][3] += part
            if len(grid) > 1001:
                raise DocumentError("Choose a document with up to 1,000 sections.")
    return grid, ""


def parse():
    kind, selection = sys.argv[1:3]
    data = sys.stdin.buffer.read(524289)
    if len(data) > 524288:
        raise ValueError("File is too large")
    if kind == "xlsx":
        return workbook_grid(data, selection)
    if kind == "pdf":
        return pdf_grid(data, selection)
    if kind in ("txt", "md"):
        return text_grid(data, kind == "md")
    reader = csv.reader(StringIO(data.decode("utf-8-sig"), newline=""),
                        delimiter="," if kind == "csv" else "\t", strict=True)
    result = []
    for row in reader:
        if not any(row):
            continue
        if len(row) > 50 or len(result) >= 1001:
            raise ValueError("Table too large")
        result.append(row)
    return result, ""


if __name__ == "__main__":
    try:
        grid, selection = parse()
        print(json.dumps({"grid": grid, "selection": selection}, ensure_ascii=False, allow_nan=False))
    except DocumentError as error:
        print(json.dumps({"error": str(error)}))
    except Exception:
        sys.exit(1)
