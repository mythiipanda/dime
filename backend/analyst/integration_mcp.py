import asyncio
import json
import os
from pathlib import Path
import sys
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mcp.server import Server
from mcp.server.stdio import stdio_server
from mcp.types import CallToolResult, ListToolsResult, TextContent, Tool, ToolAnnotations
from pydantic import ValidationError

from analyst.python_tools import catalogue, sanitize_for_wire, slim_schema, wire_default
from analyst.tools import NETWORK_TOOL_SOURCES
from analyst.tools.common import _execute_tool_bounded

READS = (
    "get_team_leaders", "get_player_ratings", "get_lineup_leaders",
    "get_shot_chart", "get_historical_leaders", "get_cap_table",
)


def failure(message: str) -> CallToolResult:
    return CallToolResult(isError=True, content=[TextContent(type="text", text=message)])


async def main() -> None:
    path = Path(os.environ.get("DIME_WAREHOUSE", ""))
    if not path.is_absolute() or not path.is_file():
        raise ValueError("Set DIME_WAREHOUSE to an existing absolute warehouse path")
    if set(READS).intersection(NETWORK_TOOL_SOURCES):
        raise ValueError("External Dime reads must be warehouse-only")
    domain = catalogue()
    tools = {name: domain[name] for name in READS}
    annotations = ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False)

    async def list_tools(_ctx: Any, _params: Any) -> ListToolsResult:
        return ListToolsResult(tools=[
            Tool(name=name, description=item.description, annotations=annotations,
                 inputSchema={**slim_schema(item.args_schema.model_json_schema()),
                              "additionalProperties": False})
            for name, item in tools.items()
        ])

    async def call_tool(_ctx: Any, params: Any) -> CallToolResult:
        tool = tools.get(params.name)
        if tool is None:
            return failure("Unknown Dime read tool")
        args = params.arguments or {}
        schema = tool.args_schema
        if len(json.dumps(args)) > 4096 or set(args).difference(schema.model_fields):
            return failure("Unexpected or oversized arguments. Check the tool schema.")
        try:
            schema.model_validate(args, strict=True)
            data = sanitize_for_wire(await _execute_tool_bounded(tools, params.name, args))
            text = json.dumps(data, allow_nan=False, default=wire_default)
        except ValidationError:
            return failure("Invalid arguments. Check the tool schema.")
        except Exception:
            return failure("Warehouse read failed. Check the selected season and data coverage.")
        if len(text) > 512_000:
            return failure("Result too large. Narrow the selection and retry.")
        return CallToolResult(content=[TextContent(type="text", text=text)],
                              structuredContent=json.loads(text), isError=data.get("ok") is False)

    server = Server("dime-warehouse", on_list_tools=list_tools, on_call_tool=call_tool)
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main())
