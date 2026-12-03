"""Short-lived worker, loaded from the running release for every generation."""
import json
import sys
from src.recap import generate_current

if __name__ == "__main__":
    # Refresh derived scores/accounting only; retained picks and locks stay immutable.
    from src.official_public import refresh
    refresh()
    print(json.dumps(generate_current(int(sys.argv[1]), int(sys.argv[2]), sys.argv[3])))
