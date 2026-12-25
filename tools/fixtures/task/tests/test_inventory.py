import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from inventory import parse_line, total_value, low_stock

ITEMS = [parse_line(l) for l in ["bolt,10,0.5", "nut,5,0.25", "gear,2,12.0"]]


def test_parse_line():
    assert parse_line("bolt,10,0.5\n") == {"name": "bolt", "quantity": 10, "unit_price": 0.5}


def test_total_value():
    assert total_value(ITEMS) == 10 * 0.5 + 5 * 0.25 + 2 * 12.0


def test_low_stock():
    assert low_stock(ITEMS) == ["gear", "nut"]
