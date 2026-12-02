import * as THREE from 'three';import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';import {RoomRenderPass} from './room-render-pass.ts';import {StableAOPass} from './stable-ao.ts';import {SMAAPass} from 'three/addons/postprocessing/SMAAPass.js';import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';import {GradePass} from './grade-pass.ts';import {createSkyDome,createSkyEnvironment} from './sky.ts';
const SUN_DIRECTION=new THREE.Vector3(-0.52,0.46,0.72).normalize();
export class Rendering {
 renderer:THREE.WebGLRenderer;scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(68,1,1,2400);composer:EffectComposer;ao:StableAOPass;grade:GradePass;bloom:UnrealBloomPass;smaa:SMAAPass;high=true;
 /** Adaptive resolution: 1 = full quality, floors at 0.66 under load. */
 scale=1;private shadowLights:THREE.DirectionalLight[]=[];private shadowFrame=0;private environment?:{texture:THREE.Texture;dispose:()=>void};private frameTimes:number[]=[];
 constructor(canvas:HTMLCanvasElement){this.renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance',stencil:false});this.renderer.info.autoReset=false;this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFShadowMap;this.renderer.toneMapping=THREE.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.12;this.renderer.setClearColor('#f4dcac');
  // Warm golden-hour sky: gradient dome, matched fog, and an environment map
  // baked from the same gradient so every material gets realistic ambient light.
  this.scene.fog=new THREE.Fog('#ecd8b4',1250,2600);
  const sky=createSkyDome(1900,{sunDirection:SUN_DIRECTION});sky.layers.set(0);this.scene.add(sky);
  this.environment=createSkyEnvironment(this.renderer,{sunDirection:SUN_DIRECTION});this.scene.environment=this.environment.texture;this.scene.environmentIntensity=.55;
  this.hemi=new THREE.HemisphereLight(0xbfd8ea,0x9a7f58,1.5);this.hemi.layers.enable(2);this.scene.add(this.hemi);
  const interior=new THREE.HemisphereLight(0xffe6c4,0x51585e,.85);interior.layers.set(1);this.scene.add(interior);
  this.camera.layers.enable(1);this.camera.layers.enable(2);
  const sun=new THREE.DirectionalLight(0xffd9a8,4.4);sun.position.copy(SUN_DIRECTION).multiplyScalar(760);sun.castShadow=true;sun.layers.enable(1);sun.shadow.camera.layers.enable(1);sun.shadow.mapSize.set(2048,2048);sun.shadow.camera.left=-730;sun.shadow.camera.right=730;sun.shadow.camera.top=650;sun.shadow.camera.bottom=-650;sun.shadow.camera.near=20;sun.shadow.camera.far=1500;sun.shadow.bias=-.00012;sun.shadow.normalBias=.65;sun.shadow.radius=3;this.scene.add(sun);this.shadowLights.push(sun);
  this.composer=new EffectComposer(this.renderer);
  this.composer.addPass(new RoomRenderPass(this.scene,this.camera,0));
  this.composer.addPass(new RoomRenderPass(this.scene,this.camera,1));
  this.ao=new StableAOPass(this.scene,this.camera,window.innerWidth,window.innerHeight);this.ao.kernelRadius=12;this.ao.minDistance=.001;this.ao.maxDistance=.06;this.composer.addPass(this.ao);
  this.composer.addPass(new RoomRenderPass(this.scene,this.camera,2));
  this.bloom=new UnrealBloomPass(new THREE.Vector2(window.innerWidth,window.innerHeight),.28,.55,.9);this.composer.addPass(this.bloom);
  this.grade=new GradePass();this.composer.addPass(this.grade);
  this.smaa=new SMAAPass();this.composer.addPass(this.smaa);
  this.composer.addPass(new OutputPass());
  this.resize();window.addEventListener('resize',()=>this.resize())}
 hemi:THREE.HemisphereLight;
 resize(){const w=innerWidth,h=innerHeight;this.applyScale();this.camera.aspect=w/h;this.camera.updateProjectionMatrix()}
 private pixelCap(){return this.high?1.5:1.25}
 private applyScale(){const ratio=Math.min(devicePixelRatio,this.pixelCap())*this.scale;this.renderer.setPixelRatio(ratio);this.renderer.setSize(innerWidth,innerHeight,false);this.composer.setPixelRatio(ratio);this.composer.setSize(innerWidth,innerHeight)}
 /**
  * Adaptive resolution: called once per second with the measured frame rate.
  * Falls back gradually (never below 66%) and recovers just as gently, so the
  * game stays fluid on weak GPUs without a visible quality cliff.
  */
 adapt(fps:number){if(!Number.isFinite(fps)||fps<=0)return;this.frameTimes.push(fps);if(this.frameTimes.length<3)return;const trend=this.frameTimes.reduce((a,b)=>a+b,0)/this.frameTimes.length;this.frameTimes.shift();
  if(trend<47&&this.scale>.66){this.scale=Math.max(.66,this.scale-.09);this.applyScale();if(this.scale<=.9&&this.high){this.bloom.enabled=false}}
  else if(trend>57&&this.scale<1){this.scale=Math.min(1,this.scale+.05);this.applyScale();if(this.scale>.9&&this.high)this.bloom.enabled=true}}
 quality(high:boolean){this.high=high;this.ao.enabled=high;this.bloom.enabled=high&&this.scale>.9;this.smaa.enabled=true;this.scale=1;this.frameTimes.length=0;this.applyScale();
  // Medium keeps PCF shadows at a lower resolution and half update rate.
  for(const light of this.shadowLights){light.shadow.mapSize.set(high?2048:1024,high?2048:1024);light.shadow.map?.dispose();light.shadow.map=null as unknown as THREE.WebGLRenderTarget}
  this.renderer.shadowMap.type=THREE.PCFShadowMap;this.scene.traverse(o=>{if(o instanceof THREE.Mesh){const materials=Array.isArray(o.material)?o.material:[o.material];for(const material of materials)material.needsUpdate=true}})}
 render(){
  // Shadows only refresh on cached lights: no per-frame scene graph walk.
  this.shadowFrame++;const update=this.high||this.shadowFrame%2===0;
  if(update)for(const light of this.shadowLights)light.shadow.needsUpdate=true;
  this.renderer.info.reset();this.composer.render()}
 dispose(){this.environment?.dispose()}
}
