"""Offline native fixture adapter: real selection/probes, no ambient gh fallback."""
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import managed_tools


def main():
    if sys.argv[2:3] == ['gh']:
        provider = Path(os.environ['PIVAN_FIXTURE_GH'])
        if not provider.is_absolute():
            raise ValueError('fixture provider must be absolute')
        # A slow/failed fake probe must fail the fixture, never query GitHub with
        # ambient tools/credentials. Git still uses its actual isolated fixture.
        managed_tools.installed_candidates = lambda *args, **kwargs: [provider]
    return managed_tools.main(sys.argv[1:])


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (managed_tools.ToolUnavailable, OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(127)
