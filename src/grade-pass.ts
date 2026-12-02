import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/**
 * Lightweight color grade applied before tone mapping: lifts the warm golden-hour
 * palette, restores saturation lost by flat ambient light, and adds a soft vignette.
 * Runs on the linear HDR buffer, so it behaves like a camera filter, not a tint.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSaturation: { value: 1.14 },
    uWarmth: { value: 1.0 },
    uContrast: { value: 1.05 },
    uVignette: { value: 0.22 },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uSaturation;
uniform float uWarmth;
uniform float uContrast;
uniform float uVignette;
varying vec2 vUv;
void main() {
  vec3 color = texture2D(tDiffuse, vUv).rgb;
  // Warm golden-hour bias: amber highlights, faintly cool shadows.
  color *= vec3(1.0 + 0.05 * uWarmth, 1.0 + 0.005 * uWarmth, 1.0 - 0.055 * uWarmth);
  color += (1.0 - color) * vec3(0.0, 0.006, 0.02) * uWarmth * 0.5;
  // Gentle contrast around mid tones.
  color = mix(color, color * color * (3.0 - 2.0 * clamp(color, 0.0, 1.0)), (uContrast - 1.0) * 0.6);
  // Saturation.
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = mix(vec3(luma), color, uSaturation);
  // Soft vignette keeps attention inside the frame.
  float d = distance(vUv, vec2(0.5, 0.46));
  color *= 1.0 - uVignette * smoothstep(0.42, 0.92, d);
  gl_FragColor = vec4(color, 1.0);
}`,
};

export class GradePass extends ShaderPass {
  constructor() {
    super(GradeShader);
  }
  set strength(value:number) {
    const clamped = THREE.MathUtils.clamp(value, 0, 1);
    this.uniforms.uSaturation.value = 1 + 0.14 * clamped;
    this.uniforms.uWarmth.value = clamped;
    this.uniforms.uContrast.value = 1 + 0.05 * clamped;
    this.uniforms.uVignette.value = 0.22 * clamped;
  }
}
