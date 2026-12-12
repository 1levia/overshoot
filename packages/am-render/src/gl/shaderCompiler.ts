import type { EffectCatalogEntry, EffectParamDef, EffectShaderDef } from '../types.js';

export interface TranspiledAmShader {
  vertexSource: string;
  fragmentSource: string;
  uniformDefs: EffectParamDef[];
  uniformNameMap: Record<string, string>;
  textureParamNames: string[];
  usesCustomVertexShader: boolean;
}

export interface CompiledEffectProgram {
  program: WebGLProgram | null;
  vertexSource: string;
  fragmentSource: string;
  uniformDefs: EffectParamDef[];
  uniformNameMap: Record<string, string>;
  textureParamNames: string[];
  uniformLocations: Map<string, WebGLUniformLocation | null>;
  attribLocations: {
    position: number;
    texcoord: number;
  };
  error?: string;
}

/**
 * Identifiers that are legal in GLSL ES 1.00 (Alight Motion shaders)
 * but reserved keywords in GLSL ES 3.00 (`#version 300 es`).
 */
const ESSL3_RESERVED_MAP: Readonly<Record<string, string>> = Object.freeze({
  smooth: 'ac_kw_smooth',
  sample: 'ac_kw_sample',
  filter: 'ac_kw_filter',
  centroid: 'ac_kw_centroid',
  noperspective: 'ac_kw_noperspective',
  patch: 'ac_kw_patch',
  subroutine: 'ac_kw_subroutine',
  common: 'ac_kw_common',
  partition: 'ac_kw_partition',
  active: 'ac_kw_active',
  resource: 'ac_kw_resource',
  coherent: 'ac_kw_coherent',
  restrict: 'ac_kw_restrict',
  readonly: 'ac_kw_readonly',
  writeonly: 'ac_kw_writeonly',
});

/**
 * Functions added as built-ins in GLSL ES 3.00 that some AM GLSL ES 1.00 shaders
 * define manually (e.g. `mat4 inverse(in mat4 m)` in 3D shape effects).
 */
const ESSL3_BUILTIN_FUNCTIONS: ReadonlySet<string> = new Set([
  'inverse',
  'transpose',
  'determinant',
  'outerProduct',
  'round',
  'roundEven',
  'trunc',
  'sinh',
  'cosh',
  'tanh',
  'asinh',
  'acosh',
  'atanh',
  'isnan',
  'isinf',
  'packSnorm2x16',
  'unpackSnorm2x16',
  'packUnorm2x16',
  'unpackUnorm2x16',
  'packHalf2x16',
  'unpackHalf2x16',
  'texelFetch',
  'textureSize',
  'textureLod',
  'textureGrad',
]);

export const AC_BUILTIN_UNIFORM_NAMES: readonly string[] = [
  'acTransform',
  'acProjectSize',
  'acScreenSize',
  'acPreviewSize',
  'acLayerSize',
  'acLayerSizeNorm',
  'acLayerScale',
  'acLayerCenter',
  'acLayerCenterNorm',
  'acLayerPivot',
  'acVelocity',
  'acAngularVelocity',
  'acScaleVelocity',
  'acTime',
  'acStartTime',
  'acEndTime',
  'acPass',
  'acIter',
  'acLayerTransform',
  'acScreenToLayer',
  'acLayerToScreen',
  'acVtoRSpace',
  'acShowGuides',
];

const BUILTIN_UNIFORM_SET = new Set<string>(AC_BUILTIN_UNIFORM_NAMES);

const SHARED_BUILTIN_UNIFORM_DECLS = `
uniform vec2 acProjectSize;
uniform vec2 acScreenSize;
uniform vec2 acPreviewSize;
uniform vec2 acLayerSize;
uniform vec2 acLayerSizeNorm;
uniform vec2 acLayerScale;
uniform vec2 acLayerCenter;
uniform vec2 acLayerCenterNorm;
uniform vec2 acLayerPivot;
uniform vec2 acVelocity;
uniform float acAngularVelocity;
uniform float acScaleVelocity;
uniform float acTime;
uniform float acStartTime;
uniform float acEndTime;
uniform int acPass;
uniform int acIter;
uniform mat3 acLayerTransform;
uniform mat4 acScreenToLayer;
uniform mat4 acLayerToScreen;
uniform mat4 acVtoRSpace;
uniform bool acShowGuides;
`.trim();

const SATURATE_HELPERS = `
float saturate(float x) { return clamp(x, 0.0, 1.0); }
vec2 saturate(vec2 x) { return clamp(x, 0.0, 1.0); }
vec3 saturate(vec3 x) { return clamp(x, 0.0, 1.0); }
vec4 saturate(vec4 x) { return clamp(x, 0.0, 1.0); }
`.trim();

const FRAGMENT_TEXTURE_HELPERS = `
struct AC_ImageInfo {
  sampler2D tex;
  vec2 size;
};

vec4 texture2D(sampler2D s, vec2 uv) {
  return texture(s, uv);
}

vec4 texture2D(sampler2D s, vec2 uv, float bias) {
  return texture(s, uv, bias);
}

vec4 texture2DCv(sampler2D tex, vec2 pos) {
  vec2 uv = (vec4(pos.xy, 0.0, 1.0) * acVtoRSpace).xy;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec4(0.0);
  }
  return texture(tex, uv);
}

vec2 getTexSize(vec2 size) {
  return (vec4(size.xy, 0.0, 1.0) * acVtoRSpace).xy;
}
`.trim();

const DEFAULT_VERTEX_MAIN = `
void main() {
  vertShaderInit();
}
`.trim();

const DEFAULT_FRAGMENT_MAIN = `
void main() {
  ac_fragColor = vec4(0.0);
}
`.trim();

/**
 * Maps an Alight Motion `<effect>` parameter definition to its GLSL uniform type.
 * Returns `null` for UI-only parameters (`section`, `tip`).
 *
 * Note: In Alight Motion, `<slider type="integer">` is still bound as a GLSL `float`
 * (UI integer snapping only); only `<selector>` is `int` and `<switch>` is `bool`.
 */
export function getParamGlslType(param: EffectParamDef): string | null {
  switch (param.kind) {
    case 'section':
    case 'tip':
      return null;
    case 'texture':
      return 'AC_ImageInfo';
    case 'color':
      return 'vec4';
    case 'point':
      return 'vec2';
    case 'xyz':
    case 'hue-disc':
      return 'vec3';
    case 'orient':
      return 'mat4';
    case 'switch':
      return 'bool';
    case 'selector':
      return 'int';
    case 'slider':
    case 'spinner':
    case 'float':
      return 'float';
    default:
      return 'float';
  }
}

export function mapGlslUniformName(paramId: string): string {
  if (paramId === 'texture') return 'ac_kw_texture';
  return ESSL3_RESERVED_MAP[paramId] ?? paramId;
}

function stripComments(source: string): string {
  return source.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function detectRedefinedBuiltins(source: string): Map<string, string> {
  const renamed = new Map<string, string>();
  const clean = stripComments(source);
  const fnDeclRe =
    /\b(?:void|float|int|uint|bool|vec[234]|ivec[234]|uvec[234]|bvec[234]|mat[234](?:x[234])?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = fnDeclRe.exec(clean)) !== null) {
    const fnName = match[1];
    if (fnName && ESSL3_BUILTIN_FUNCTIONS.has(fnName)) {
      renamed.set(fnName, `ac_fn_${fnName}`);
    }
  }
  return renamed;
}

/**
 * Rewrites GLSL ES 1.00 shader body tokens into strict GLSL ES 3.00 (`#version 300 es`)
 * while preserving comments verbatim.
 */
function rewriteGlslBodyToEs300(
  rawSource: string,
  stage: 'vertex' | 'fragment',
): string {
  // Strip any stray #version directive if present
  const withoutVersion = rawSource.replace(/^\s*#version[^\n]*\n?/gm, '');
  const renamedFunctions = detectRedefinedBuiltins(withoutVersion);

  const commentOrCodeRe = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|[^/]+|\//g;
  const parts = withoutVersion.match(commentOrCodeRe);
  if (!parts) return withoutVersion;

  return parts
    .map((chunk) => {
      if (chunk.startsWith('//') || chunk.startsWith('/*')) {
        return chunk;
      }
      return chunk.replace(
        /(\.\s*)?\b([A-Za-z_][A-Za-z0-9_]*)\b/g,
        (full, dotPrefix: string | undefined, ident: string) => {
          if (dotPrefix) {
            if (ident === 'texture') return `${dotPrefix}tex`;
            const reserved = ESSL3_RESERVED_MAP[ident];
            if (reserved) return `${dotPrefix}${reserved}`;
            return full;
          }
          if (ident === 'varying') {
            return stage === 'vertex' ? 'out' : 'in';
          }
          if (ident === 'attribute' && stage === 'vertex') {
            return 'in';
          }
          if (ident === 'gl_FragColor' && stage === 'fragment') {
            return 'ac_fragColor';
          }
          if (ident === 'texture') {
            return 'ac_kw_texture';
          }
          const reserved = ESSL3_RESERVED_MAP[ident];
          if (reserved) return reserved;
          const fnRename = renamedFunctions.get(ident);
          if (fnRename) return fnRename;
          return full;
        },
      );
    })
    .join('');
}

function collectUniformMetadata(entry: EffectCatalogEntry): {
  uniformDefs: EffectParamDef[];
  uniformNameMap: Record<string, string>;
  textureParamNames: string[];
  vertexUniformLines: string[];
  fragmentUniformLines: string[];
} {
  const uniformDefs: EffectParamDef[] = [];
  const uniformNameMap: Record<string, string> = {};
  const textureParamNames: string[] = [];
  const vertexUniformLines: string[] = [];
  const fragmentUniformLines: string[] = [];
  const seen = new Set<string>();

  for (const param of entry.params ?? []) {
    if (!param.id) continue;
    const glslType = getParamGlslType(param);
    if (!glslType) continue;
    if (seen.has(param.id) || BUILTIN_UNIFORM_SET.has(param.id)) continue;
    seen.add(param.id);

    const mapped = mapGlslUniformName(param.id);
    uniformDefs.push(param);
    uniformNameMap[param.id] = mapped;

    if (param.kind === 'texture') {
      textureParamNames.push(param.id);
      fragmentUniformLines.push(`uniform AC_ImageInfo ${mapped};`);
    } else {
      const decl = `uniform ${glslType} ${mapped};`;
      vertexUniformLines.push(decl);
      fragmentUniformLines.push(decl);
    }
  }

  return {
    uniformDefs,
    uniformNameMap,
    textureParamNames,
    vertexUniformLines,
    fragmentUniformLines,
  };
}

function resolvePrecision(precision?: string): 'lowp' | 'mediump' | 'highp' {
  if (precision === 'low' || precision === 'lowp') return 'lowp';
  if (precision === 'medium' || precision === 'mediump') return 'mediump';
  return 'highp';
}

function findMatchingCounterpartShader(
  entry: EffectCatalogEntry,
  shader: EffectShaderDef,
  wantedType: 'vertex' | 'fragment',
): EffectShaderDef | undefined {
  const candidates = (entry.shaders ?? []).filter((s) => s.type === wantedType);
  if (candidates.length === 0) return undefined;
  if (shader.group !== undefined) {
    const sameGroup = candidates.find((s) => s.group === shader.group);
    if (sameGroup) return sameGroup;
  }
  const untagged = candidates.find((s) => s.group === undefined);
  return untagged;
}

function buildVertexSource(
  vertexUniformLines: string[],
  customVertexShader?: EffectShaderDef,
): string {
  const body = customVertexShader
    ? rewriteGlslBodyToEs300(customVertexShader.source, 'vertex')
    : DEFAULT_VERTEX_MAIN;
  const includeSaturate =
    customVertexShader !== undefined && !/\bsaturate\s*\(/.test('') && !/\b(?:float|vec[234])\s+saturate\s*\(/.test(stripComments(customVertexShader.source));

  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    '',
    'layout(location = 0) in vec4 ac_internal_position;',
    'layout(location = 1) in vec2 ac_internal_texcoord;',
    '',
    'out vec2 acScreenNorm;',
    'out vec2 acLayerNorm;',
    '',
    'uniform mat4 acTransform;',
    SHARED_BUILTIN_UNIFORM_DECLS,
    vertexUniformLines.length > 0 ? '\n' + vertexUniformLines.join('\n') : '',
    '',
    includeSaturate ? SATURATE_HELPERS + '\n' : '',
    'void vertShaderInit() {',
    '  gl_Position = ac_internal_position;',
    '  acScreenNorm = (vec4(ac_internal_texcoord, 0.0, 1.0) * acTransform).xy;',
    '  acLayerNorm = (vec4(acScreenNorm, 0.0, 1.0) * acScreenToLayer).xy;',
    '}',
    '',
    body,
    '',
  ].join('\n');
}

function buildFragmentSource(
  fragmentUniformLines: string[],
  fragmentShader?: EffectShaderDef,
): string {
  const precision = resolvePrecision(fragmentShader?.precision);
  const rawSource = fragmentShader?.source ?? '';
  const cleanRaw = stripComments(rawSource);
  const userDefinesSaturate = /\b(?:float|vec[234])\s+saturate\s*\(/.test(cleanRaw);
  const body = fragmentShader
    ? rewriteGlslBodyToEs300(rawSource, 'fragment')
    : DEFAULT_FRAGMENT_MAIN;

  return [
    '#version 300 es',
    `precision ${precision} float;`,
    'precision highp int;',
    '',
    'in vec2 acScreenNorm;',
    'in vec2 acLayerNorm;',
    'out vec4 ac_fragColor;',
    '',
    SHARED_BUILTIN_UNIFORM_DECLS,
    '',
    FRAGMENT_TEXTURE_HELPERS,
    userDefinesSaturate ? '' : '\n' + SATURATE_HELPERS,
    fragmentUniformLines.length > 0 ? '\n' + fragmentUniformLines.join('\n') : '',
    '',
    body,
    '',
  ].join('\n');
}

/**
 * Transpiles an Alight Motion GLSL ES 1.00 effect shader (plus its matching vertex/fragment
 * counterpart if present in the same group) into WebGL2 GLSL ES 3.00 (`#version 300 es`).
 *
 * Emitting `#version 300 es` enables dynamic `for` loop bounds (required by ~81 AM effects
 * including Gaussian Blur, Motion Blur, Directional Blur, Zoom Blur, Borders, and Shadow)
 * and native `int` overloads of `min`/`max`/`abs`/`clamp` across desktop WebGL2/ANGLE.
 */
export function transpileAmShaderToWebGL2(
  entry: EffectCatalogEntry,
  shader: EffectShaderDef,
): TranspiledAmShader {
  const {
    uniformDefs,
    uniformNameMap,
    textureParamNames,
    vertexUniformLines,
    fragmentUniformLines,
  } = collectUniformMetadata(entry);

  let vertexShaderDef: EffectShaderDef | undefined;
  let fragmentShaderDef: EffectShaderDef | undefined;

  if (shader.type === 'vertex') {
    vertexShaderDef = shader;
    fragmentShaderDef = findMatchingCounterpartShader(entry, shader, 'fragment');
  } else {
    fragmentShaderDef = shader;
    vertexShaderDef = findMatchingCounterpartShader(entry, shader, 'vertex');
  }

  const vertexSource = buildVertexSource(vertexUniformLines, vertexShaderDef);
  const fragmentSource = buildFragmentSource(fragmentUniformLines, fragmentShaderDef);

  return {
    vertexSource,
    fragmentSource,
    uniformDefs,
    uniformNameMap,
    textureParamNames,
    usesCustomVertexShader: vertexShaderDef !== undefined,
  };
}

function compileStage(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): { shader: WebGLShader | null; error?: string } {
  const shader = gl.createShader(type);
  if (!shader) {
    return { shader: null, error: 'Failed to allocate WebGLShader.' };
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'Unknown GLSL compilation error';
    gl.deleteShader(shader);
    return { shader: null, error: info };
  }
  return { shader };
}

/**
 * Compiles and links an Alight Motion effect shader into a WebGL2 program with
 * graceful error reporting (never throws on shader compile/link errors).
 */
export function compileAmEffectProgram(
  gl: WebGL2RenderingContext,
  entry: EffectCatalogEntry,
  shader: EffectShaderDef,
): CompiledEffectProgram {
  const transpiled = transpileAmShaderToWebGL2(entry, shader);
  const uniformLocations = new Map<string, WebGLUniformLocation | null>();

  const fail = (error: string): CompiledEffectProgram => {
    console.warn(`[am-render] Failed to compile effect "${entry.id}" (group=${shader.group ?? 'default'}): ${error}`);
    return {
      program: null,
      vertexSource: transpiled.vertexSource,
      fragmentSource: transpiled.fragmentSource,
      uniformDefs: transpiled.uniformDefs,
      uniformNameMap: transpiled.uniformNameMap,
      textureParamNames: transpiled.textureParamNames,
      uniformLocations,
      attribLocations: { position: -1, texcoord: -1 },
      error,
    };
  };

  const vsResult = compileStage(gl, gl.VERTEX_SHADER, transpiled.vertexSource);
  if (!vsResult.shader) {
    return fail(`Vertex shader error: ${vsResult.error ?? 'unknown'}`);
  }

  const fsResult = compileStage(gl, gl.FRAGMENT_SHADER, transpiled.fragmentSource);
  if (!fsResult.shader) {
    gl.deleteShader(vsResult.shader);
    return fail(`Fragment shader error: ${fsResult.error ?? 'unknown'}`);
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vsResult.shader);
    gl.deleteShader(fsResult.shader);
    return fail('Failed to allocate WebGLProgram.');
  }

  gl.attachShader(program, vsResult.shader);
  gl.attachShader(program, fsResult.shader);
  gl.linkProgram(program);
  gl.deleteShader(vsResult.shader);
  gl.deleteShader(fsResult.shader);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) ?? 'Unknown GLSL link error';
    gl.deleteProgram(program);
    return fail(`Program link error: ${info}`);
  }

  for (const name of AC_BUILTIN_UNIFORM_NAMES) {
    uniformLocations.set(name, gl.getUniformLocation(program, name));
  }

  for (const param of transpiled.uniformDefs) {
    const mapped = transpiled.uniformNameMap[param.id] ?? param.id;
    if (param.kind === 'texture') {
      uniformLocations.set(`${param.id}.tex`, gl.getUniformLocation(program, `${mapped}.tex`));
      uniformLocations.set(`${param.id}.size`, gl.getUniformLocation(program, `${mapped}.size`));
    } else {
      uniformLocations.set(param.id, gl.getUniformLocation(program, mapped));
    }
  }

  return {
    program,
    vertexSource: transpiled.vertexSource,
    fragmentSource: transpiled.fragmentSource,
    uniformDefs: transpiled.uniformDefs,
    uniformNameMap: transpiled.uniformNameMap,
    textureParamNames: transpiled.textureParamNames,
    uniformLocations,
    attribLocations: {
      position: gl.getAttribLocation(program, 'ac_internal_position'),
      texcoord: gl.getAttribLocation(program, 'ac_internal_texcoord'),
    },
  };
}
