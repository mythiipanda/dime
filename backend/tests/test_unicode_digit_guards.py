import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from shared.contracts import normalize_name


def test_isdigit_accepts_unicode_digits_that_int_rejects():
    superscript_two = '²'
    assert superscript_two.isdigit()
    try:
        int(superscript_two)
        raise SystemExit("int() should reject unicode digits")
    except ValueError:
        pass
    assert not (superscript_two.isascii() and superscript_two.isdigit())


def test_ascii_digits_still_parse():
    assert '2544'.isascii() and '2544'.isdigit()
    assert int('2544') == 2544


def test_unicode_digit_player_name_falls_through_to_resolution():
    name = 'player²'
    key = name.strip()
    assert not (key.isascii() and key.isdigit())
    assert normalize_name(name) == 'player2'
