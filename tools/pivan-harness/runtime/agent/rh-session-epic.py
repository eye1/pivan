#!/usr/bin/env python3
import argparse
import json
import sys

from task_create_input import EPIC_ERROR, epic_id
from task_create_session import matching_epic_folder
from task_watch import request


def main(argv):
    parser = argparse.ArgumentParser(
        prog="pivan-harness session-epic",
        description="Make this epic assistant session, started without an epic, the assistant of an epic, "
                    "including after Resume. A session attaches once.",
        epilog="Prints one JSON result: status, then epicId and epicPath, or message. Exit 0 only when the "
               "app confirmed the saved epic. Running it again is safe.",
    )
    parser.add_argument("epic", help="Epic ID (E0014) or exact folder name in this workspace")
    args = parser.parse_args(argv)
    try:
        selected = epic_id(args.epic)
        if selected is None or not matching_epic_folder(args.epic, selected):
            raise ValueError(EPIC_ERROR)
        result = request({"action": "session-epic", "epicId": selected})
    except ValueError as error:
        result = {"status": "rejected", "message": f"{str(error).rstrip('.')}. The epic is unaffected."}
    print(json.dumps(result))
    return 0 if result["status"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
