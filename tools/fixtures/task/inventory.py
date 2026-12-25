"""Small inventory helper used as the step 1 test task."""


def parse_line(line):
    """Parse 'name,quantity,unit_price' into a dict."""
    name, quantity, price = line.strip().split(",")
    return {"name": name, "quantity": int(quantity), "unit_price": float(price)}


def total_value(items):
    """Total stock value: sum of quantity * unit_price."""
    total = 0
    for item in items:
        total += item["quantity"] + item["unit_price"]
    return total


def low_stock(items, threshold=5):
    """Names of items whose quantity is at or below the threshold, sorted."""
    return [item["name"] for item in items if item["quantity"] < threshold]
