import * as THREE from 'three';
import {Sky} from 'three/addons/objects/Sky.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RoomRenderPass} from './room-render-pass.ts';
import {StableAOPass} from './stable-ao.ts';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';

/** Sunny-afternoon art direction: warm sun, saturated greens and a real atmospheric sky. */
const SUN_DIRECTION=new THREE.Vector3(-370,650,290).normalize();
const FOG_COLOR='#cfe0ea';

export class Rendering {
 renderer:THREE.WebGLRenderer;scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(68,1,1,2400);composer!:EffectComposer;ao!:StableAOPass;high=true;sky:Sky;sun:THREE.DirectionalLight;shadowLights:THREE.DirectionalLight[]=[];
 frameIndex=0;renderScale=1;baseScale=1;lastAdapt=0;
 constructor(canvas:HTMLCanvasElement){
  this.renderer=new THREE.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
  this.renderer.info.autoReset=false;this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  this.renderer.toneMapping=THREE.NeutralToneMapping;this.renderer.toneMappingExposure=1.18;
  // A physical sky dome replaces the flat grey backdrop; only the outdoor layer sees it.
  this.sky=new Sky();this.sky.scale.setScalar(2600);this.sky.layers.set(0);
  this.sky.material.uniforms.turbidity.value=4.5;this.sky.material.uniforms.rayleigh.value=1.6;
  this.sky.material.uniforms.mieCoefficient.value=.004;this.sky.material.uniforms.mieDirectionalG.value=.85;
  this.sky.material.uniforms.sunPosition.value.copy(SUN_DIRECTION);
  this.scene.add(this.sky);
  this.scene.fog=new THREE.Fog(FOG_COLOR,1300,2600);
  const hemi=new THREE.HemisphereLight(0xbcd6f2,0x9a8a63,2.15);hemi.layers.enable(2);this.scene.add(hemi);
  const interior=new THREE.HemisphereLight(0xffe6c2,0x6d6154,1.05);interior.layers.set(1);this.scene.add(interior);
  this.camera.layers.enable(1);this.camera.layers.enable(2);
  this.sun=new THREE.DirectionalLight(0xffe7bd,3.55);
  this.sun.position.set(-370,650,290);this.sun.castShadow=true;this.sun.shadow.autoUpdate=false;
  this.sun.layers.enable(1);this.sun.shadow.camera.layers.enable(1);
  this.sun.shadow.mapSize.set(2048,2048);this.sun.shadow.camera.left=-730;this.sun.shadow.camera.right=730;
  this.sun.shadow.camera.top=650;this.sun.shadow.camera.bottom=-650;this.sun.shadow.camera.near=20;this.sun.shadow.camera.far=1500;
  this.sun.shadow.bias=-.00012;this.sun.shadow.normalBias=.65;this.sun.shadow.radius=3;
  this.scene.add(this.sun);this.shadowLights=[this.sun];
  this.composer=this.buildComposer();
  this.resize();window.addEventListener('resize',()=>this.resize())
 }
 /** Hardware MSAA replaces the SMAA post chain: fewer full-screen passes, crisper voxel edges. */
 private buildComposer(){
  const size=this.renderer.getDrawingBufferSize(new THREE.Vector2());
  const target=new THREE.WebGLRenderTarget(Math.max(2,size.x),Math.max(2,size.y),{samples:this.high?4:2,type:THREE.HalfFloatType});
  const composer=new EffectComposer(this.renderer,target);
  composer.addPass(new RoomRenderPass(this.scene,this.camera,0));
  composer.addPass(new RoomRenderPass(this.scene,this.camera,1));
  this.ao=new StableAOPass(this.scene,this.camera,size.x,size.y);
  this.ao.kernelRadius=12;this.ao.minDistance=.001;this.ao.maxDistance=.06;
  composer.addPass(this.ao);
  composer.addPass(new RoomRenderPass(this.scene,this.camera,2));
  composer.addPass(new OutputPass());
  return composer
 }
 resize(){const w=innerWidth,h=innerHeight;this.baseScale=Math.min(devicePixelRatio,this.high?1.5:1);
  const ratio=this.baseScale*this.renderScale;
  this.renderer.setPixelRatio(ratio);this.renderer.setSize(w,h,false);
  this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
  this.composer.setPixelRatio(ratio);this.composer.setSize(w,h)}
 quality(high:boolean){if(high===this.high){this.resize();return}this.high=high;
  this.renderer.shadowMap.type=high?THREE.PCFSoftShadowMap:THREE.PCFShadowMap;
  this.composer.dispose();this.ao.dispose();this.composer=this.buildComposer();this.ao.enabled=high;this.renderScale=Math.min(this.renderScale,1);this.resize()}
 /** Adaptive resolution: trade a little sharpness for stable frame pacing on weaker GPUs. */
 reportFps(fps:number,now:number){
  if(now-this.lastAdapt<2500)return;
  const previous=this.renderScale;
  if(fps<34&&this.renderScale>.6)this.renderScale=.6;
  else if(fps<46&&this.renderScale>.78)this.renderScale=.78;
  else if(fps>57&&this.renderScale<1)this.renderScale=Math.min(1,this.renderScale+.2);
  if(this.renderScale!==previous){this.lastAdapt=now;this.resize()}
 }
 render(){
  this.frameIndex++;
  // Static sun geometry: refreshing the 2048 shadow map at 30 Hz is visually identical and halves shadow cost.
  if((this.frameIndex&1)===0)for(const light of this.shadowLights)light.shadow.needsUpdate=true;
  this.renderer.info.reset();this.composer.render()
 }
}
