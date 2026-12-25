# graphify reference: GitHub clone and cross-repo merge

> **`clone` is disabled in this repository (see "Repository rules" in SKILL.md). Only merging local subfolders is allowed.**

Load this when the user passed one or more `https://github.com/...` URLs, or named several local subfolders to merge into one graph.

### Step 0 - Clone GitHub repo(s) (only if a GitHub URL was given)

**Single repo:**
```bash
LOCAL_PATH=$(GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify clone <github-url> [--branch <branch>])
# Use LOCAL_PATH as the target for all subsequent steps
```

**Multiple repos (cross-repo graph):**
```bash
# Clone each repo, run the full pipeline on each, then merge
GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify clone <url1>   # → ~/.graphify/repos/<owner1>/<repo1>
GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify clone <url2>   # → ~/.graphify/repos/<owner2>/<repo2>
# Run /graphify on each local path to produce their graph.json files
# Then merge:
GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify merge-graphs \
  ~/.graphify/repos/<owner1>/<repo1>/graphify-out/graph.json \
  ~/.graphify/repos/<owner2>/<repo2>/graphify-out/graph.json \
  --out graphify-out/cross-repo-graph.json
```

Graphify clones into `~/.graphify/repos/<owner>/<repo>` and reuses existing clones on repeat runs. Each node in the merged graph carries a `repo` attribute so you can filter by origin.

**Multiple local subfolders (monorepo or multi-service layout):**

The skill pipeline writes all intermediate and final outputs to `graphify-out/` in the current working directory. Running the skill on each subfolder separately will clobber the same output dir. Instead, use the CLI directly for each subfolder — it places `graphify-out/` *inside* the scanned path:

```bash
GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify extract ./core/ --code-only     # → ./core/graphify-out/graph.json
GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify extract ./service/ --code-only  # → ./service/graphify-out/graph.json
GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify extract ./platform/ --code-only # → ./platform/graphify-out/graph.json

# Then merge at the project root:
GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify merge-graphs \
  ./core/graphify-out/graph.json \
  ./service/graphify-out/graph.json \
  ./platform/graphify-out/graph.json \
  --out graphify-out/graph.json
```

Once `graphify-out/graph.json` exists, the fast path above takes over: any codebase question runs `graphify query` directly on the merged graph — no re-extraction, no size gate.
