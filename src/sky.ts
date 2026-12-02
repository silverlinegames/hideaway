import * as THREE from 'three';

/**
 * Golden-hour procedural sky: a gradient dome with a sun disc and warm haze.
 * The same shader feeds a PMREM environment map, so outdoor materials receive
 * believable ambient and specular light without any external asset.
 */
export interface SkyOptions {
  top?: string;
  mid?: string;
  horizon?: string;
  bottom?: string;
  sunColor?: string;
  sunDirection?: THREE.Vector3;
}

const skyVertexShader = /* glsl */ `
varying vec3 vWorldDirection;
void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldDirection = worldPosition.xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position.z = gl_Position.w; // Always the far plane; never occludes the world.
}`;

const skyFragmentShader = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uBottom;
uniform vec3 uSunColor;
uniform vec3 uSunDirection;
varying vec3 vWorldDirection;
void main() {
  vec3 direction = normalize(vWorldDirection);
  float h = direction.y;
  vec3 sky = mix(uHorizon, uMid, smoothstep(0.02, 0.24, h));
  sky = mix(sky, uTop, smoothstep(0.18, 0.72, h));
  sky = mix(sky, uBottom, smoothstep(-0.02, -0.18, h));
  float sunAmount = clamp(dot(direction, normalize(uSunDirection)), 0.0, 1.0);
  sky += uSunColor * (pow(sunAmount, 420.0) * 1.35 + pow(sunAmount, 32.0) * 0.28 + pow(sunAmount, 6.0) * 0.06);
  gl_FragColor = vec4(sky, 1.0);
}`;

function skyMaterial(options:SkyOptions) {
  return new THREE.ShaderMaterial({
    vertexShader: skyVertexShader,
    fragmentShader: skyFragmentShader,
    uniforms: {
      uTop: { value: new THREE.Color(options.top ?? '#5f93c9') },
      uMid: { value: new THREE.Color(options.mid ?? '#a7c6da') },
      uHorizon: { value: new THREE.Color(options.horizon ?? '#f4dcac') },
      uBottom: { value: new THREE.Color(options.bottom ?? '#8d7f5f') },
      uSunColor: { value: new THREE.Color(options.sunColor ?? '#ffd9a3') },
      uSunDirection: { value: (options.sunDirection ?? new THREE.Vector3(-0.55, 0.42, 0.72)).clone().normalize() },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

/** A large dome added to the scene; only visible to the outdoor layer. */
export function createSkyDome(radius:number, options:SkyOptions = {}):THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), skyMaterial(options));
  mesh.name = 'sky-dome';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

/** Bakes the same gradient into a small PMREM environment texture. */
export function createSkyEnvironment(renderer:THREE.WebGLRenderer, options:SkyOptions = {}):{texture:THREE.Texture; dispose:()=>void} {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  scene.add(createSkyDome(50, options));
  const target = pmrem.fromScene(scene, 0.06, 1, 120);
  const texture = target.texture;
  return { texture, dispose: () => { target.dispose(); pmrem.dispose(); } };
}
