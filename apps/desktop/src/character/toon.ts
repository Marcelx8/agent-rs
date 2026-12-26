// How a character is drawn. Two flat tones with a clean edge between them, a
// thin light rim and an ink line, all under the same light and shadows as the
// rest of the 3D view.
import * as THREE from "three";

export type Kind = "skin" | "eyes" | "hair" | "cloth" | "metal";
/** What the shaded side of each stuff is multiplied by. */
const SHADE: Record<Kind, [number, number, number]> = { skin: [0.93, 0.7, 0.68], eyes: [0.86, 0.84, 0.93], hair: [0.58, 0.58, 0.74], cloth: [0.62, 0.6, 0.76], metal: [0.42, 0.44, 0.58] };
const DARK: [number, number, number] = [0.5, 0.5, 0.64];

const VERTEX = /* glsl */ `
#include <common>
#include <color_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
varying vec3 vN;
varying vec3 vV;
varying vec2 vU;
void main() {
  vU = uv;
  #include <color_vertex>
  #include <beginnormal_vertex>
  #include <morphinstance_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vN = normalize(transformedNormal);
  vV = -mvPosition.xyz;
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
}`;
const FRAGMENT = /* glsl */ `
#include <common>
#include <packing>
#include <color_pars_fragment>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
uniform vec3 paint;
uniform vec3 shade;
uniform float fill;
uniform float shine;
#ifdef PICTURE
uniform sampler2D map;
#endif
varying vec3 vN;
varying vec3 vV;
varying vec2 vU;
void main() {
  vec4 base = vec4(paint, 1.0);
  #ifdef PICTURE
  base *= texture2D(map, vU);
  #endif
  #ifdef USE_COLOR
  base.rgb *= vColor.rgb;
  #endif
  if (base.a < 0.02) discard;
  vec3 n = normalize(vN);
  vec3 v = normalize(vV);
  #ifdef DOUBLE_SIDED
  if (!gl_FrontFacing) n = -n;
  #endif
  vec3 toLight = vec3(0.3, 0.6, 0.7);
  vec3 key = vec3(1.0);
  #if NUM_DIR_LIGHTS > 0
  toLight = directionalLights[0].direction;
  key = directionalLights[0].color / 1.9;
  #endif
  float half_ = dot(n, toLight) * 0.5 + 0.5;
  float open = getShadowMask();
  #ifdef EYES
  float lit = mix(0.35, 1.0, smoothstep(0.3, 0.7, open));
  #else
  float lit = smoothstep(0.49, 0.525, half_) * smoothstep(0.35, 0.65, open);
  #endif
  key = mix(vec3(1.0), key, 0.85);
  vec3 low = shade * mix(0.7, 1.0, clamp(fill / 0.45, 0.0, 1.35)) * mix(vec3(1.0), key, 0.4);
  vec3 c = base.rgb * mix(low, key, lit);
  // A rim where the form turns away towards the light.
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0) * smoothstep(0.5, 0.75, half_) * open;
  #ifndef EYES
  c += base.rgb * smoothstep(0.42, 0.5, rim) * 0.28 * key;
  #endif
  if (shine > 0.0) {
    float s = pow(clamp(dot(n, normalize(toLight + v)), 0.0, 1.0), 40.0);
    c = mix(c, vec3(1.0) * key, smoothstep(0.4, 0.46, s) * shine * lit);
  }
  gl_FragColor = vec4(c, base.a);
  #include <colorspace_fragment>
}`;

const luma = (c: THREE.Color) => 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;

export function toon(kind: Kind, color: string, map: THREE.Texture | undefined, colors: boolean, fill: number): THREE.ShaderMaterial {
  const paint = new THREE.Color(color);
  // Dark cloth goes darker in shade than light cloth does.
  const t = kind === "cloth" ? Math.min(1, Math.max(0, (luma(paint) - 0.05) / 0.35)) : 1;
  const m = new THREE.ShaderMaterial({
    name: kind,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), paint: { value: paint }, shade: { value: new THREE.Vector3(...SHADE[kind].map((x, k) => DARK[k] + (x - DARK[k]) * t)) }, fill: { value: fill }, shine: { value: kind === "metal" ? 0.8 : 0 }, map: { value: map ?? null } },
    defines: { ...(map && { PICTURE: "" }), ...(kind === "eyes" && { EYES: "" }) },
    lights: true,
    vertexColors: colors,
    toneMapped: false,
    transparent: kind === "eyes",
  });
  if (kind === "eyes") (m.depthWrite = false), (m.polygonOffset = true), (m.polygonOffsetFactor = -1), (m.polygonOffsetUnits = -2);
  return m;
}

/** The ink line: the same skin once more, a little bigger and seen from behind. */
export function inkOf(kind: Kind, color: string, colors: boolean): THREE.ShaderMaterial {
  const c = new THREE.Color(color);
  const by = kind === "skin" ? [0.3, 0.1, 0.09] : [0.09, 0.08, 0.1];
  return new THREE.ShaderMaterial({
    name: "ink line",
    uniforms: { paint: { value: new THREE.Color(c.r * by[0] + 0.004, c.g * by[1] + 0.003, c.b * by[2] + 0.006) }, px: { value: 1 } },
    vertexShader: /* glsl */ `
#include <common>
#include <color_pars_vertex>
#include <skinning_pars_vertex>
uniform float px;
void main() {
  #include <color_vertex>
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 at = modelViewMatrix * vec4(transformed, 1.0);
  float wide = clamp(-at.z * 0.00115 * px, 0.0004, 0.006);
  // three turns the normal round for a back side.
  at.xyz -= transformedNormal * wide;
  gl_Position = projectionMatrix * at;
}`,
    fragmentShader: /* glsl */ `
#include <common>
#include <color_pars_fragment>
uniform vec3 paint;
void main() {
  gl_FragColor = vec4(paint, 1.0);
  #ifdef USE_COLOR
  gl_FragColor.rgb *= min(vColor.rgb * 1.5, vec3(1.0));
  #endif
  #include <colorspace_fragment>
}`,
    side: THREE.BackSide,
    vertexColors: colors,
    toneMapped: false,
  });
}

/** For files: a plain surface every program knows. */
export function plain(kind: Kind, color: string, map: THREE.Texture | undefined, colors: boolean, name: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ name, color, map: map ?? null, vertexColors: colors, roughness: kind === "metal" ? 0.3 : 1, metalness: kind === "metal" ? 1 : 0 });
  if (kind === "eyes") (m.transparent = true), (m.depthWrite = false);
  return m;
}
