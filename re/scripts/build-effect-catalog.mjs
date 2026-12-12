import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const extractedBase = path.join(root, 're', 'extracted', 'base');
const effectsDir = path.join(extractedBase, 'assets', 'effects');
const shapesDir = path.join(extractedBase, 'assets', 'shapes');
const shadersDir = path.join(extractedBase, 'assets', 'shaders');
const stringsXmlPath = path.join(root, 're', 'decompiled', 'base', 'resources', 'res', 'values', 'strings.xml');
const generatedDir = path.join(root, 're', 'generated');
const samplePath = path.join(root, 'samples', 'prstdap-1182.xml');

fs.mkdirSync(generatedDir, { recursive: true });

// 1. Load resolved strings from decompiled resources (if available)
const stringMap = new Map();
if (fs.existsSync(stringsXmlPath)) {
  const strParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    parseTagValue: false,
    trimValues: false,
  });
  const doc = strParser.parse(fs.readFileSync(stringsXmlPath, 'utf-8'));
  const items = doc?.resources?.string;
  const arr = Array.isArray(items) ? items : items ? [items] : [];
  for (const item of arr) {
    if (item && typeof item === 'object' && item['@_name']) {
      stringMap.set(String(item['@_name']), item['#text'] !== undefined ? String(item['#text']) : '');
    }
  }
}

function resolveStr(val) {
  if (val === undefined || val === null) return undefined;
  const s = String(val);
  const m = s.match(/^@(?:am:)?string\/(.+)$/);
  if (m && stringMap.has(m[1])) {
    return stringMap.get(m[1]).replace(/\\(['"])/g, '$1').replace(/\\n/g, '\n');
  }
  return s;
}

const orderedParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: false,
  cdataPropName: '#cdata',
  processEntities: true,
});

function getTag(node) {
  for (const k of Object.keys(node)) {
    if (k !== ':@' && k !== '#text' && k !== '#cdata' && k !== '?xml' && k !== '#comment') {
      return k;
    }
  }
  return undefined;
}

function getTextContent(nodes) {
  if (!Array.isArray(nodes)) return '';
  let out = '';
  for (const n of nodes) {
    if (typeof n['#cdata'] === 'string') {
      out += n['#cdata'];
    } else if (Array.isArray(n['#cdata'])) {
      for (const c of n['#cdata']) {
        if (typeof c['#text'] === 'string') out += c['#text'];
      }
    } else if (typeof n['#text'] === 'string') {
      out += n['#text'];
    }
  }
  return out;
}

function parseParams(paramsNodes) {
  const params = [];
  for (const node of paramsNodes) {
    const kind = getTag(node);
    if (!kind) continue;
    const attrs = node[':@'] ?? {};
    const entry = {
      kind,
      id: attrs.id ?? '',
      label: resolveStr(attrs.label),
      rawLabel: attrs.label,
      default: attrs.default,
      value: attrs.value,
      min: attrs.min,
      max: attrs.max,
      step: attrs.step,
      type: attrs.type,
      srcType: attrs.srcType,
      src: attrs.src,
      downsample: attrs.downsample,
      style: attrs.style,
      enabled: attrs.enabled,
      bias: attrs.bias,
      multiplier: attrs.multiplier,
      alpha: attrs.alpha,
      invert: attrs.invert,
      applyto: attrs.applyto,
    };
    const subNodes = Array.isArray(node[kind]) ? node[kind] : [];
    const choices = [];
    for (const sub of subNodes) {
      if (getTag(sub) === 'choice') {
        const ca = sub[':@'] ?? {};
        choices.push({
          value: ca.value,
          label: resolveStr(ca.label),
          enableTargets: ca.enableTargets,
        });
      }
    }
    if (choices.length > 0) {
      entry.choices = choices;
    }
    // Strip undefined keys for compact JSON
    for (const k of Object.keys(entry)) {
      if (entry[k] === undefined) delete entry[k];
    }
    params.push(entry);
  }
  return params;
}

// Track built-ins across all shaders & scripts
const shaderAcIdentifiers = new Map();
const shaderNonStdCalls = new Map();
const shaderPrecisions = new Map();
const shaderTypes = new Map();
const scriptAmMembers = new Map();
const scriptElProps = new Map();
const scriptEnvProps = new Map();
const scriptFnNames = new Map();
const paramKinds = new Map();
const effectRootTags = new Map();

const GLSL_STD = new Set([
  'void', 'float', 'int', 'bool', 'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4', 'bvec2', 'bvec3', 'bvec4',
  'mat2', 'mat3', 'mat4', 'sampler2D', 'samplerCube', 'if', 'else', 'for', 'while', 'return', 'break', 'continue',
  'discard', 'struct', 'const', 'uniform', 'varying', 'attribute', 'in', 'out', 'inout', 'main',
  'radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'pow', 'exp', 'log', 'exp2', 'log2',
  'sqrt', 'inversesqrt', 'abs', 'sign', 'floor', 'ceil', 'fract', 'mod', 'min', 'max', 'clamp', 'mix',
  'step', 'smoothstep', 'length', 'distance', 'dot', 'cross', 'normalize', 'faceforward', 'reflect', 'refract',
  'matrixCompMult', 'lessThan', 'lessThanEqual', 'greaterThan', 'greaterThanEqual', 'equal', 'notEqual',
  'any', 'all', 'not', 'texture2D', 'texture2DProj', 'texture2DLod', 'textureCube', 'dFdx', 'dFdy', 'fwidth',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'round', 'roundEven', 'trunc', 'isnan', 'isinf',
  'floatBitsToInt', 'intBitsToFloat', 'texelFetch', 'texture', 'textureSize', 'textureLod', 'textureGrad',
]);

function bump(map, key, file) {
  const cur = map.get(key) ?? { count: 0, sampleFiles: [] };
  cur.count += 1;
  if (cur.sampleFiles.length < 5 && !cur.sampleFiles.includes(file)) {
    cur.sampleFiles.push(file);
  }
  map.set(key, cur);
}

function scanShader(src, file) {
  // Strip single-line and block comments
  const cleaned = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  // Locally declared functions inside this shader
  const localFns = new Set();
  for (const m of cleaned.matchAll(/(?:void|float|int|bool|vec[234]|ivec[234]|mat[234])\s+([A-Za-z_]\w*)\s*\(/g)) {
    localFns.add(m[1]);
  }
  // ac* identifiers
  for (const m of cleaned.matchAll(/\bac[A-Z]\w*/g)) {
    bump(shaderAcIdentifiers, m[0], file);
  }
  // Function calls not in GLSL std and not locally declared
  for (const m of cleaned.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
    const fn = m[1];
    if (!GLSL_STD.has(fn) && !localFns.has(fn)) {
      bump(shaderNonStdCalls, fn, file);
    }
  }
}

function scanScript(src, file) {
  const cleaned = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const m of cleaned.matchAll(/\bAM\.([A-Za-z_$]\w*(?:\.[A-Za-z_$]\w*)?)/g)) {
    bump(scriptAmMembers, `AM.${m[1]}`, file);
  }
  for (const m of cleaned.matchAll(/\bel(?:\.[A-Za-z_$]\w*)+/g)) {
    bump(scriptElProps, m[0], file);
  }
  for (const m of cleaned.matchAll(/\benv(?:\.[A-Za-z_$]\w*)+/g)) {
    bump(scriptEnvProps, m[0], file);
  }
  for (const m of cleaned.matchAll(/\bfunction\s+([A-Za-z_$]\w*)\s*\(/g)) {
    bump(scriptFnNames, m[1], file);
  }
}

// 2. Parse all effects/*.xml
const effects = [];
const presetsFiles = [];
const parseErrors = [];

function listXmlRecursive(dir, relBase = '') {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listXmlRecursive(full, rel));
    } else if (entry.name.endsWith('.xml')) {
      results.push(rel);
    }
  }
  return results.sort();
}

const effectFiles = listXmlRecursive(effectsDir);
for (const file of effectFiles) {
  const fullPath = path.join(effectsDir, file);
  try {
    const xml = fs.readFileSync(fullPath, 'utf-8');
    const parsed = orderedParser.parse(xml);
    const rootNode = parsed.find((n) => getTag(n) !== undefined);
    if (!rootNode) continue;
    const rootTag = getTag(rootNode);
    bump(effectRootTags, rootTag, file);

    if (rootTag !== 'effect') {
      presetsFiles.push({ file, rootTag });
      continue;
    }

    const attrs = rootNode[':@'] ?? {};
    const children = Array.isArray(rootNode[rootTag]) ? rootNode[rootTag] : [];

    let params = [];
    const shaders = [];
    const scripts = [];
    const passes = [];
    let iterParam = undefined;

    for (const child of children) {
      const tag = getTag(child);
      if (!tag) continue;
      const ca = child[':@'] ?? {};
      const sub = Array.isArray(child[tag]) ? child[tag] : [];

      if (tag === 'params') {
        params = parseParams(sub);
        for (const p of params) bump(paramKinds, p.kind, file);
      } else if (tag === 'shader') {
        const source = getTextContent(sub);
        const stype = ca.type ?? 'fragment';
        const prec = ca.precision ?? 'default';
        bump(shaderTypes, stype, file);
        bump(shaderPrecisions, prec, file);
        scanShader(source, file);
        shaders.push({
          type: stype,
          precision: ca.precision,
          group: ca.group,
          id: ca.id,
          fastMath: ca.fastMath === 'true' ? true : undefined,
          source,
        });
      } else if (tag === 'script') {
        const source = getTextContent(sub);
        if (source) scanScript(source, file);
        scripts.push({
          lang: ca.lang ?? 'js',
          external: ca.external,
          source,
        });
      } else if (tag === 'iterations') {
        iterParam = ca.param ?? 'iter';
      } else if (tag === 'passes') {
        for (const pNode of sub) {
          if (getTag(pNode) === 'pass') {
            passes.push(pNode[':@'] ?? {});
          }
        }
      } else if (tag === 'pass' || tag === 'pipeline') {
        passes.push({ tag, attrs: ca, childCount: sub.length });
      }
    }

    effects.push({
      id: attrs.id ?? '',
      file: `assets/effects/${file}`,
      name: resolveStr(attrs.name),
      rawName: attrs.name,
      desc: resolveStr(attrs.desc),
      category: attrs.category,
      tags: attrs.tags ? String(attrs.tags).split(',').map((t) => t.trim()).filter(Boolean) : [],
      internal: attrs.internal === 'true',
      autoTransform: attrs['auto-transform'] === 'true',
      thumb: attrs.thumb,
      extraAttrs: Object.fromEntries(
        Object.entries(attrs).filter(
          ([k]) => !['id', 'name', 'desc', 'category', 'tags', 'internal', 'auto-transform', 'thumb'].includes(k)
        )
      ),
      params,
      hasShader: shaders.length > 0,
      hasScript: scripts.length > 0,
      shaders,
      scripts,
      iterParam,
      passes: passes.length > 0 ? passes : undefined,
    });
  } catch (err) {
    parseErrors.push({ file, error: err instanceof Error ? err.message : String(err) });
  }
}

// 3. Parse all shapes/*.xml
const shapes = [];
if (fs.existsSync(shapesDir)) {
  const shapeFiles = fs.readdirSync(shapesDir).filter((f) => f.endsWith('.xml')).sort();
  for (const file of shapeFiles) {
    const fullPath = path.join(shapesDir, file);
    try {
      const xml = fs.readFileSync(fullPath, 'utf-8');
      const parsed = orderedParser.parse(xml);
      const rootNode = parsed.find((n) => getTag(n) !== undefined);
      if (!rootNode) continue;
      const rootTag = getTag(rootNode);
      const attrs = rootNode[':@'] ?? {};
      const children = Array.isArray(rootNode[rootTag]) ? rootNode[rootTag] : [];
      let params = [];
      const scripts = [];
      const handles = [];
      for (const child of children) {
        const tag = getTag(child);
        const ca = child[':@'] ?? {};
        const sub = Array.isArray(child[tag]) ? child[tag] : [];
        if (tag === 'params') params = parseParams(sub);
        else if (tag === 'handle') handles.push(ca);
        else if (tag === 'script') {
          const source = getTextContent(sub);
          scanScript(source, `shapes/${file}`);
          scripts.push({ lang: ca.lang ?? 'js', source });
        }
      }
      shapes.push({
        id: attrs.id ?? '',
        file: `assets/shapes/${file}`,
        name: resolveStr(attrs.name),
        params,
        handles,
        scripts,
      });
    } catch (err) {
      parseErrors.push({ file: `shapes/${file}`, error: err instanceof Error ? err.message : String(err) });
    }
  }
}

// 4. List engine shaders
const engineShaders = fs.existsSync(shadersDir)
  ? fs.readdirSync(shadersDir).sort().map((f) => ({
      file: `assets/shaders/${f}`,
      source: fs.readFileSync(path.join(shadersDir, f), 'utf-8'),
    }))
  : [];

function mapToSortedObj(map) {
  return Object.fromEntries(
    [...map.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
  );
}

// 5. Cross-check against sample project
const sampleCheck = { sampleFound: false, totalUnique: 0, matched: [], missing: [] };
if (fs.existsSync(samplePath)) {
  sampleCheck.sampleFound = true;
  const sampleXml = fs.readFileSync(samplePath, 'utf-8');
  const ids = new Set();
  for (const m of sampleXml.matchAll(/<effect\s+[^>]*id="([^"]+)"/g)) {
    ids.add(m[1]);
  }
  const byId = new Map(effects.map((e) => [e.id, e]));
  sampleCheck.totalUnique = ids.size;
  for (const id of [...ids].sort()) {
    const found = byId.get(id);
    if (found) {
      sampleCheck.matched.push({
        id,
        file: found.file,
        name: found.name,
        hasShader: found.hasShader,
        hasScript: found.hasScript,
        autoTransform: found.autoTransform,
        paramCount: found.params.length,
      });
    } else {
      sampleCheck.missing.push(id);
    }
  }
}

const catalog = {
  generatedAt: new Date().toISOString(),
  stringsLoaded: stringMap.size,
  counts: {
    effectXmlFiles: effectFiles.length,
    effects: effects.length,
    nonEffectXmlFiles: presetsFiles.length,
    shapes: shapes.length,
    engineShaders: engineShaders.length,
    parseErrors: parseErrors.length,
  },
  presetsFiles,
  parseErrors,
  effects,
  shapes,
  engineShaders,
};

const builtins = {
  generatedAt: new Date().toISOString(),
  effectRootTags: mapToSortedObj(effectRootTags),
  paramKinds: mapToSortedObj(paramKinds),
  shaderTypes: mapToSortedObj(shaderTypes),
  shaderPrecisions: mapToSortedObj(shaderPrecisions),
  shaderAcIdentifiers: mapToSortedObj(shaderAcIdentifiers),
  shaderNonStdCalls: mapToSortedObj(shaderNonStdCalls),
  scriptAmMembers: mapToSortedObj(scriptAmMembers),
  scriptElProps: mapToSortedObj(scriptElProps),
  scriptEnvProps: mapToSortedObj(scriptEnvProps),
  scriptFnNames: mapToSortedObj(scriptFnNames),
  sampleCheck,
};

fs.writeFileSync(path.join(generatedDir, 'effects-catalog.json'), JSON.stringify(catalog, null, 2));
fs.writeFileSync(path.join(generatedDir, 'effect-builtins.json'), JSON.stringify(builtins, null, 2));

console.log(
  JSON.stringify(
    {
      stringsLoaded: stringMap.size,
      counts: catalog.counts,
      sampleMatched: sampleCheck.matched.length,
      sampleTotal: sampleCheck.totalUnique,
      sampleMissing: sampleCheck.missing,
      acIdentifierCount: shaderAcIdentifiers.size,
      shaderNonStdCallCount: shaderNonStdCalls.size,
      scriptAmMemberCount: scriptAmMembers.size,
      scriptElPropCount: scriptElProps.size,
    },
    null,
    2
  )
);
