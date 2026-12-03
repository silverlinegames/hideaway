import * as THREE from 'three';import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';import {RoomRenderPass} from './room-render-pass.ts';import {StableAOPass} from './stable-ao.ts';import {SMAAPass} from 'three/addons/postprocessing/SMAAPass.js';import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';

/** Procedural gradient sky: warm horizon, deep azure zenith and a soft sun halo. */
const SKY_VERT=`varying vec3 vWorld;void main(){vWorld=(modelMatrix*vec4(position,1.0)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const SKY_FRAG=`varying vec3 vWorld;uniform vec3 topColor;uniform vec3 horizonColor;uniform vec3 sunColor;uniform vec3 sunDirection;
void main(){
 vec3 dir=normalize(vWorld);
 float h=clamp(dir.y*1.4+.06,0.0,1.0);
 vec3 sky=mix(horizonColor,topColor,pow(h,.58));
 float sun=pow(max(dot(dir,normalize(sunDirection)),0.0),420.0);
 float halo=pow(max(dot(dir,normalize(sunDirection)),0.0),16.0)*.20;
 float band=.5+.5*sin(dir.y*18.0)*.015;
 sky+=sunColor*(sun*1.35+halo)*band;
 sky=mix(horizonColor*.96,sky,clamp(dir.y*4.2+.55,0.0,1.0));
 gl_FragColor=vec4(sky,1.0);
}`;
function createSkyMaterial(){return new THREE.ShaderMaterial({vertexShader:SKY_VERT,fragmentShader:SKY_FRAG,side:THREE.BackSide,depthWrite:false,uniforms:{topColor:{value:new THREE.Color('#3f8fd4')},horizonColor:{value:new THREE.Color('#dceff2')},sunColor:{value:new THREE.Color('#ffe9bd')},sunDirection:{value:new THREE.Vector3(-370,650,290).normalize()}}})}
const SUN_POSITION=new THREE.Vector3(-370,650,290);

export class Rendering {
 renderer:THREE.WebGLRenderer;scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(68,1,1,2400);composer:EffectComposer;ao:StableAOPass;overlayPass:RoomRenderPass;smaa:SMAAPass;high=true;hemi:THREE.HemisphereLight;
 /** Perf: cached shadow casters and a frame counter replace a full scene traversal every frame. */
 private shadowLights:THREE.DirectionalLight[]=[];private frameIndex=0;private frameEMA=16.7;private lastRenderAt=0;private renderScale=1;private lastScaleChange=0;
 /** Layer-2 overlay (highlight + particles) is skipped entirely when nothing uses it. */
 overlayEnabled=true;
 constructor(canvas:HTMLCanvasElement){this.renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});this.renderer.info.autoReset=false;this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFShadowMap;this.renderer.toneMapping=THREE.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.24;
  // Vivid sky dome replaces the flat grey-green backdrop; the fog matches the horizon.
  this.scene.background=new THREE.Color('#dceff2');this.scene.fog=new THREE.Fog('#dceef2',1500,3100);
  const skyMaterial=createSkyMaterial();const sky=new THREE.Mesh(new THREE.SphereGeometry(2250,24,16),skyMaterial);sky.frustumCulled=false;sky.layers.set(0);this.scene.add(sky);
  // Image-based ambient light from the same sky gives materials soft, believable shading.
  const pmrem=new THREE.PMREMGenerator(this.renderer);const envScene=new THREE.Scene();envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100,16,12),skyMaterial));const env=pmrem.fromScene(envScene,.09);this.scene.environment=env.texture;this.scene.environmentIntensity=.42;pmrem.dispose();envScene.clear();
  this.hemi=new THREE.HemisphereLight(0xcfe4ff,0x93b078,2.45);this.hemi.layers.enable(2);this.scene.add(this.hemi);
  const interior=new THREE.HemisphereLight(0xfff0dc,0x5f6a66,1.05);interior.layers.set(1);this.scene.add(interior);
  this.camera.layers.enable(1);this.camera.layers.enable(2);
  const sun=new THREE.DirectionalLight(0xfff2d9,3.75);sun.position.copy(SUN_POSITION);sun.castShadow=true;sun.layers.enable(1);sun.shadow.camera.layers.enable(1);sun.shadow.autoUpdate=false;sun.shadow.mapSize.set(2048,2048);sun.shadow.camera.left=-730;sun.shadow.camera.right=730;sun.shadow.camera.top=650;sun.shadow.camera.bottom=-650;sun.shadow.camera.near=20;sun.shadow.camera.far=1500;sun.shadow.bias=-.00012;sun.shadow.normalBias=.65;sun.shadow.radius=3;this.scene.add(sun);this.shadowLights.push(sun);
  this.composer=new EffectComposer(this.renderer);this.composer.addPass(new RoomRenderPass(this.scene,this.camera,0));this.composer.addPass(new RoomRenderPass(this.scene,this.camera,1));this.ao=new StableAOPass(this.scene,this.camera,window.innerWidth,window.innerHeight);this.ao.kernelRadius=12;this.ao.minDistance=.001;this.ao.maxDistance=.06;this.composer.addPass(this.ao);this.overlayPass=new RoomRenderPass(this.scene,this.camera,2);this.composer.addPass(this.overlayPass);this.smaa=new SMAAPass();this.composer.addPass(this.smaa);this.composer.addPass(new OutputPass());this.resize();window.addEventListener('resize',()=>this.resize())}
 resize(){const w=innerWidth,h=innerHeight;const base=Math.min(devicePixelRatio,this.high?1.5:1)*this.renderScale;this.renderer.setPixelRatio(base);this.renderer.setSize(w,h,false);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.composer.setPixelRatio(base);this.composer.setSize(w,h)}
 quality(high:boolean){this.high=high;this.ao.enabled=high;this.smaa.enabled=high;this.renderer.shadowMap.enabled=true;this.renderScale=1;this.resize()}
 /** Adaptive resolution: sustained slow frames shrink the buffer, fast frames restore it. */
 private adaptResolution(now:number){const min=1000/42,max=1000/57;
  if(this.frameEMA>min&&this.renderScale>.55&&now-this.lastScaleChange>1500){this.renderScale=Math.max(.55,this.renderScale*.87);this.lastScaleChange=now;this.resize()}
  else if(this.frameEMA<max&&this.renderScale<1&&now-this.lastScaleChange>4000){this.renderScale=Math.min(1,this.renderScale*1.08);this.lastScaleChange=now;this.resize()}}
 render(){const now=performance.now();const delta=this.lastRenderAt?now-this.lastRenderAt:16.7;this.lastRenderAt=now;this.frameEMA=this.frameEMA*.9+delta*.1;this.frameIndex++;
  // Shadows refresh every frame on high quality, every other frame on medium.
  if(this.frameIndex%(this.high?1:2)===0)for(const light of this.shadowLights)light.shadow.needsUpdate=true;
  this.overlayPass.enabled=this.overlayEnabled;
  if(this.frameIndex%75===0)this.adaptResolution(now);
  this.renderer.info.reset();this.composer.render()}
}
