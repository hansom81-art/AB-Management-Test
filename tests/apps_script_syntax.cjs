// Reads Code.gs as strictly as the Apps Script editor does. Its parser is older than the engine that runs the code,
// so running the code in Node proves nothing about this (#176). Allowed: ES2018 and `??`, which the real editor accepted.
// Usage: node --expose-internals tests/apps_script_syntax.cjs <the published code.js, or a .gs file>
const fs = require("node:fs"), acorn = require("internal/deps/acorn/acorn/dist/acorn"); // the parser inside Node: nothing to install

function problems(source) {
  const found = [], say = (node, text) => found.push(`${node.loc.start.line}: ${text}`), named = new Set();
  let tree;
  try { tree = acorn.parse(source, { ecmaVersion: 2020, sourceType: "script", locations: true }); } catch (error) { return [`${error.loc?.line}: ${error.message}`]; }
  for (const node of tree.body) if (node.type === "FunctionDeclaration") named.add(node.id.name);
  (function walk(node) {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node.type !== "string") return;
    if (node.bigint) say(node, "BigInt literal");
    if (node.type === "ChainExpression") say(node, "optional chaining");
    if (node.type === "CatchClause" && !node.param) say(node, "catch without a name");
    if (node.type === "ImportExpression" || node.type === "MetaProperty") say(node, node.type);
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && /^(at|replaceAll|findLast|findLastIndex|hasOwn|toSorted|toReversed|toSpliced|groupBy)$/.test(node.callee.property.name)) say(node, `newer method ${node.callee.property.name}`);
    Object.values(node).forEach(walk);
  })(tree);
  // Google and the page call these by name.
  const called = [...source.matchAll(/\bcall\(\\?"(\w+)\\?"/g), ...source.matchAll(/newTrigger\("(\w+)"\)/g)].map(m => m[1]);
  for (const name of new Set(["doGet", ...called])) if (!named.has(name)) found.push(`${name} is not a function declaration`);
  return found;
}

(async () => {
  const file = process.argv[2], text = fs.readFileSync(file, "utf8");
  const source = file.endsWith(".gs") ? text : (await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`)).code;
  const found = problems(source);
  console.log(found.join("\n") || "ok");
  process.exit(found.length ? 1 : 0);
})();
