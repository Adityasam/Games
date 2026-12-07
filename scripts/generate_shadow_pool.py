"""Generate the Shadow Match puzzle pool.

    python scripts/generate_shadow_pool.py            # writes games/shadow_match/data/pool.json
    python scripts/generate_shadow_pool.py --stats    # also prints rejection statistics

Regenerating changes every future daily puzzle: only do it before launch or
with a new seed in config.json.
"""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from games.shadow_match.config import CONFIG, POOL_FILE  # noqa: E402
from games.shadow_match.generate import build_pool  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--seed", default=CONFIG["pool"]["seed"])
    parser.add_argument("--count", type=int, default=CONFIG["pool"]["target_per_difficulty"])
    parser.add_argument("--out", type=Path, default=POOL_FILE)
    args = parser.parse_args()

    t = time.time()
    pool = build_pool(args.seed, args.count)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    # One puzzle per line: small diffs, still valid JSON.
    lines = ['{', f'  "seed": {json.dumps(pool["seed"])},', f'  "raster": {json.dumps(pool["raster"])},',
             '  "puzzles": {']
    for di, (difficulty, puzzles) in enumerate(pool["puzzles"].items()):
        lines.append(f'    {json.dumps(difficulty)}: [')
        lines += [f'      {json.dumps(p, separators=(",", ":"))}{"," if i < len(puzzles) - 1 else ""}'
                  for i, p in enumerate(puzzles)]
        lines.append('    ]' + (',' if di < len(pool["puzzles"]) - 1 else ''))
    lines += ['  }', '}', '']
    args.out.write_text('\n'.join(lines), encoding='utf-8')

    counts = {d: len(p) for d, p in pool["puzzles"].items()}
    print(f"wrote {args.out} {counts} in {time.time() - t:.1f}s")


if __name__ == "__main__":
    main()
