const assert=require('assert/strict'),{EventEmitter}=require('events'),{createService,DARK_BG_HEX,LIGHT_BG_HEX,DARK_BG_RGBA}=require('../src/main/browser/browser-color-scheme');
(async()=>{
 const theme=new EventEmitter();theme.shouldUseDarkColors=false;theme.themeSource='system';const errors=[],service=createService({nativeTheme:theme,onError:e=>errors.push(e)});
 assert((await service.set('dark')).pending);const wc=new EventEmitter(),commands=[],bgs=[];let attached=false;
 const view={setBackgroundColor:c=>bgs.push(c)};
 wc.isDestroyed=()=>false;wc.debugger={isAttached:()=>attached,attach:()=>attached=true,sendCommand:async(name,args)=>commands.push({name,args})};service.bind(wc,view);
 assert.equal(bgs.at(-1),DARK_BG_HEX,'深色模式下绑定视图瞬间同步深色底，杜绝白屏');
 await service.set('dark');assert.equal(commands.at(-1).args.enabled,true);assert.equal(commands.at(-2).args.features[0].value,'dark');assert.deepEqual(commands.at(-3),{name:'Emulation.setDefaultBackgroundColorOverride',args:{color:DARK_BG_RGBA}});assert.equal(theme.themeSource,'system');
 await service.set('light');assert.equal(bgs.at(-1),LIGHT_BG_HEX,'浅色模式切回白色底');assert.equal(commands.at(-1).args.enabled,false);assert.equal(commands.at(-2).args.features[0].value,'light');assert.deepEqual(commands.at(-3),{name:'Emulation.setDefaultBackgroundColorOverride',args:{}});
 await service.set('system');assert.equal(commands.at(-1).args.enabled,false);assert.equal(commands.at(-2).args.features[0].value,'');
 theme.shouldUseDarkColors=true;theme.emit('updated');await service.set('system');assert.equal(bgs.at(-1),DARK_BG_HEX,'跟随系统深色时同步深色底');assert.equal(commands.at(-1).args.enabled,true);
 // 跨源主帧导航开始时即重新注入深色画布覆盖，不等 dom-ready
 const beforeNav=commands.length;
 wc.emit('did-start-navigation',{},'https://cloud.tencent.com',false,true);
 await new Promise(r=>setImmediate(r));
 assert(commands.length>beforeNav,'主帧开始导航立即刷新深色画布与强制暗黑');
 assert.deepEqual(commands.at(-3),{name:'Emulation.setDefaultBackgroundColorOverride',args:{color:DARK_BG_RGBA}});
 // 页内 hash/子帧导航不重复刷 CDP
 const beforeInPlace=commands.length;
 wc.emit('did-start-navigation',{},'https://cloud.tencent.com#sec',true,true);
 wc.emit('did-start-navigation',{},'https://iframe.test',false,false);
 await new Promise(r=>setImmediate(r));
 assert.equal(commands.length,beforeInPlace,'页内或子帧导航不冗余重刷');
 attached=false;wc.emit('dom-ready');await service.set('dark');assert(attached);assert.equal(commands.at(-1).args.enabled,true);
 await Promise.all([service.set('dark'),service.set('light'),service.set('dark'),service.set('light')]);assert.equal(commands.at(-1).args.enabled,false);
 wc.debugger.sendCommand=async()=>{throw Error('protocol failed');};wc.emit('did-finish-load');await new Promise(r=>setImmediate(r));assert.equal(errors.length,1);
 let destroyedDuringCmd=false;
 wc.isDestroyed=()=>destroyedDuringCmd;
 wc.debugger.sendCommand=async()=>{destroyedDuringCmd=true;throw new TypeError('Object has been destroyed');};
 await service.set('dark');
 assert.equal(errors.length,1,'页面销毁期间不触发错误提示');
 wc.isDestroyed=()=>false;
 wc.debugger.sendCommand=async()=>{throw Error('protocol failed');};
 await assert.rejects(service.set('dark'),/protocol failed/);service.dispose();assert.equal(theme.listenerCount('updated'),0);
 console.log('网页深色：三态、独立视图、防白屏底色、跨源导航、快速切换和错误反馈通过');
})().catch(e=>{console.error(e);process.exitCode=1;});
