/* Ubupods GNOME Shell extension — Ubuntu 24.04 (GNOME 46)
 * Watches $XDG_STATE_HOME/librepods/status.json, shows top-bar icon + popup
 * like omarchy-pods Panel.qml but in GNOME. Calls librepods-ctl for controls.
 * No BlueZ polling — file watch only.
 */
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// inline Model.js (can't use ES import for plain script in prefs-less ext)
const NOISE_OFF=0, NOISE_ANC=1, NOISE_TRANSPARENCY=2, NOISE_ADAPTIVE=3;
const LID_OPEN=0, LID_CLOSED=1, LID_UNKNOWN=2;
const EAR_PAUSE_ONE_OUT=0, EAR_PAUSE_BOTH_OUT=1, EAR_DISABLED=2;
const SUPPORTED_SCHEMA=1, LEVEL_UNKNOWN=-1, NOISE_UNKNOWN=-1, EAR_BEHAVIOR_COUNT=3;
const GLYPH_CHECK="✓";
function intOr(v,f){let n=parseInt(v,10);return Number.isFinite(n)?n:f}
function boolOr(v,f){return v===undefined?f:v===true}
function defaultPod(){return{level:LEVEL_UNKNOWN,charging:false,inEar:false}}
function defaultStatus(){return{ok:false,lastError:"",schemaVersion:0,schemaTooNew:false,connected:false,deviceName:"",modelName:"",isProSeries:false,isHeadset:false,supportsNoiseOff:true,supportsNoiseControl:true,supportsAdaptive:false,supportsConversationalAwareness:false,supportsOneBudANC:false,noiseMode:NOISE_UNKNOWN,adaptiveNoiseLevel:0,oneBudANC:false,conversationalAwareness:false,earDetectionBehavior:EAR_PAUSE_ONE_OUT,lidState:LID_UNKNOWN,left:defaultPod(),right:defaultPod(),caseBattery:{level:LEVEL_UNKNOWN,charging:false},headset:{level:LEVEL_UNKNOWN,charging:false}}}
function podFrom(raw){let p=defaultPod();if(!raw||typeof raw!=="object")return p;if(raw.available!==true)return p;p.level=intOr(raw.level,LEVEL_UNKNOWN);p.charging=raw.charging===true;p.inEar=raw.in_ear===true;return p}
function parseStatus(raw){let s=defaultStatus();let t=String(raw||"").trim();if(t===""){s.lastError="The librepods status file is empty";return s}let parsed;try{parsed=JSON.parse(t)}catch(e){s.lastError="Could not read the librepods status file";return s}if(!parsed||typeof parsed!=="object"||parsed.schema_version===undefined){s.lastError="The librepods status file carried no schema_version";return s}s.schemaVersion=intOr(parsed.schema_version,0);if(s.schemaVersion>SUPPORTED_SCHEMA){s.schemaTooNew=true;s.lastError=`librepods speaks status schema ${s.schemaVersion}, this panel reads ${SUPPORTED_SCHEMA}`;return s}s.ok=true;s.connected=parsed.connected===true;s.deviceName=String(parsed.device_name||"");s.modelName=String(parsed.model_name||"");s.isProSeries=parsed.is_pro_series===true;s.isHeadset=parsed.is_headset===true;s.supportsNoiseOff=parsed.supports_noise_off!==false;s.supportsNoiseControl=boolOr(parsed.supports_noise_control,true);s.supportsAdaptive=boolOr(parsed.supports_adaptive,s.isProSeries);s.supportsConversationalAwareness=boolOr(parsed.supports_conversational_awareness,s.isProSeries);s.supportsOneBudANC=boolOr(parsed.supports_one_bud_anc,s.isProSeries);s.noiseMode=intOr(parsed.noise_mode,NOISE_UNKNOWN);s.adaptiveNoiseLevel=intOr(parsed.adaptive_noise_level,0);s.oneBudANC=parsed.one_bud_anc_mode===true;s.conversationalAwareness=parsed.conversational_awareness===true;s.earDetectionBehavior=intOr(parsed.ear_detection_behavior,EAR_PAUSE_ONE_OUT);s.lidState=intOr(parsed.lid_state,LID_UNKNOWN);s.left=podFrom(parsed.left);s.right=podFrom(parsed.right);let cr=podFrom(parsed["case"]);s.caseBattery={level:cr.level,charging:cr.charging};let hr=podFrom(parsed.headset);s.headset={level:hr.level,charging:hr.charging};return s}
function availableModes(a,b,c){if(!a)return[];let m=[];if(b)m.push(NOISE_OFF);m.push(NOISE_TRANSPARENCY);if(c)m.push(NOISE_ADAPTIVE);m.push(NOISE_ANC);return m}
function noiseModeName(x){if(x===NOISE_OFF)return"Off";if(x===NOISE_ANC)return"Noise Cancellation";if(x===NOISE_TRANSPARENCY)return"Transparency";if(x===NOISE_ADAPTIVE)return"Adaptive";return"Unknown"}
function noiseModeVerb(x){let v=["noise:off","noise:anc","noise:transparency","noise:adaptive"];return x>=0&&x<v.length?v[x]:""}
function earDetectionVerb(x){let v=["ear:one","ear:both","ear:off"];return x>=0&&x<v.length?v[x]:""}
function earDetectionName(x){if(x===EAR_PAUSE_ONE_OUT)return"Pause when one is out";if(x===EAR_PAUSE_BOTH_OUT)return"Pause when both are out";if(x===EAR_DISABLED)return"Never pause";return"Unknown"}
function levelText(l){return l===LEVEL_UNKNOWN?"--":String(l)+"%"}
function lidText(l){if(l===LID_OPEN)return"Open";if(l===LID_CLOSED)return"Closed";return""}
function podMeta(p){if(p.charging)return"Charging";if(p.inEar)return"In ear";return""}
function elideError(t){let v=String(t||"").replace(/\s+/g," ").trim();return v.length>140?v.substring(0,137)+"…":v}

const SETTLE_MS=4000, ACTION_MS=2200;

function statePath(){
    let xdg = GLib.getenv('XDG_STATE_HOME');
    if(!xdg) xdg = GLib.get_home_dir() + '/.local/state';
    return xdg + '/librepods/status.json';
}
function ctlPath(){
    let env = GLib.getenv('UBUPODS_CTL');
    if(env) return env;
    let home = GLib.get_home_dir();
    for(let p of [home+'/.local/bin/librepods-ctl', '/usr/local/bin/librepods-ctl']){
        if(GLib.file_test(p, GLib.FileTest.EXISTS)) return p;
    }
    return 'librepods-ctl';
}

const UbupodsIndicator = GObject.registerClass(
class UbupodsIndicator extends PanelMenu.Button {
    _init(){
        super._init(0.0, 'Ubupods', false);
        this._box = new St.BoxLayout({vertical:false, style_class:'panel-status-menu-box'});
        this._icon = new St.Icon({icon_name:'audio-headphones-symbolic', style_class:'system-status-icon'});
        this._label = new St.Label({text:'', style_class:'ubupods-label', y_align:Clutter.ActorAlign.CENTER});
        this._box.add_child(this._icon);
        this._box.add_child(this._label);
        this.add_child(this._box);

        // state like Service.qml
        this._daemonReachable=false; this._connected=false; this._modelName=""; this._deviceName="";
        this._isPro=false; this._isHeadset=false; this._supNoiseOff=true; this._supNoise=true;
        this._supAdaptive=false; this._supCA=false; this._supOneBud=false;
        this._noiseMode=NOISE_UNKNOWN; this._adaptive=0; this._oneBud=false; this._ca=false;
        this._ear=EAR_PAUSE_ONE_OUT; this._lid=LID_UNKNOWN;
        this._left=defaultPod(); this._right=defaultPod();
        this._caseBat={level:LEVEL_UNKNOWN,charging:false}; this._headset={level:LEVEL_UNKNOWN,charging:false};
        this._schemaUnsupported=false; this._lastError=""; this._actionStatus="";
        this._pendingField=""; this._pendingValue=null; this._pendingId=0; this._actionId=0;
        this._queued=null; this._busy=false;
        this._hideWhenDisconnected=true;

        this._file = Gio.File.new_for_path(statePath());
        this._dirMon=null; this._fileMon=null;
        this._setupMonitors();
        this._refresh();
        // also poll every 2s in case monitor missed (like indicator)
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, ()=>{ this._refresh(); return GLib.SOURCE_CONTINUE; });

        // click: left opens menu (default), right cycles mode
        this.connect('button-press-event', (actor, ev)=>{
            if(ev.get_button()===3){
                this._cycleNoise(); return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _setupMonitors(){
        try{
            let dir = Gio.File.new_for_path(GLib.path_get_dirname(statePath()));
            this._dirMon = dir.monitor_directory(Gio.FileMonitorFlags.NONE, null);
            this._dirMon.connect('changed', (m,f,o,evt)=>{
                if(f.get_basename()==='status.json' || (o && o.get_basename()==='status.json'))
                    this._refresh();
            });
            this._fileMon = this._file.monitor_file(Gio.FileMonitorFlags.NONE, null);
            this._fileMon.connect('changed', ()=> this._refresh());
        }catch(e){ log(`[ubupods] monitor failed: ${e}`); }
    }

    _refresh(){
        try{
            if(!GLib.file_test(statePath(), GLib.FileTest.EXISTS)){
                this._stateGone(); this._rebuild(); return;
            }
            let [ok, contents] = GLib.file_get_contents(statePath());
            if(!ok){ this._stateGone(); this._rebuild(); return; }
            let raw = imports.byteArray.toString(contents);
            this._applyLine(raw);
        }catch(e){ this._lastError = elideError(String(e)); this._daemonReachable=true; }
        this._rebuild();
    }
    _stateGone(){ this._daemonReachable=false; this._connected=false; this._schemaUnsupported=false; this._lastError=""; }
    _applyLine(raw){
        let s=parseStatus(raw);
        if(!s.ok){ this._daemonReachable=true; this._connected=false; this._schemaUnsupported=s.schemaTooNew; this._lastError=s.lastError; return; }
        this._daemonReachable=true; this._schemaUnsupported=false; this._lastError="";
        this._connected=s.connected; this._deviceName=s.deviceName; this._modelName=s.modelName;
        this._isPro=s.isProSeries; this._isHeadset=s.isHeadset;
        this._supNoiseOff=s.supportsNoiseOff; this._supNoise=s.supportsNoiseControl;
        this._supAdaptive=s.supportsAdaptive; this._supCA=s.supportsConversationalAwareness; this._supOneBud=s.supportsOneBudANC;
        this._left=s.left; this._right=s.right; this._caseBat=s.caseBattery; this._headset=s.headset; this._lid=s.lidState;
        this._noiseMode=this._settle('noiseMode', s.noiseMode);
        this._adaptive=this._settle('adaptiveNoiseLevel', s.adaptiveNoiseLevel);
        this._oneBud=this._settle('oneBudANC', s.oneBudANC);
        this._ca=this._settle('conversationalAwareness', s.conversationalAwareness);
        this._ear=this._settle('earDetectionBehavior', s.earDetectionBehavior);
    }
    _settle(field, reported){
        if(this._pendingField!==field) return reported;
        if(reported===this._pendingValue){ this._clearPending(); return reported; }
        return this._pendingValue;
    }
    _clearPending(){
        this._pendingField=""; this._pendingValue=null;
        if(this._pendingId){ GLib.source_remove(this._pendingId); this._pendingId=0; }
    }
    _armSettle(){
        if(this._pendingId) GLib.source_remove(this._pendingId);
        this._pendingId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, ()=>{
            this._clearPending(); this._refresh(); this._pendingId=0; return GLib.SOURCE_REMOVE;
        });
    }
    _fieldAttr(f){
        return {noiseMode:'_noiseMode', adaptiveNoiseLevel:'_adaptive', oneBudANC:'_oneBud', conversationalAwareness:'_ca', earDetectionBehavior:'_ear'}[f]||f;
    }
    _send(verb, field, optimistic){
        if(!verb) return;
        if(this._busy){
            this._queued=[verb,field,optimistic];
            this._pendingField=field; this._pendingValue=optimistic;
            this[this._fieldAttr(field)]=optimistic; this._armSettle(); this._rebuild(); return;
        }
        this._pendingField=field; this._pendingValue=optimistic;
        this[this._fieldAttr(field)]=optimistic; this._armSettle();
        this._busy=true; this._rebuild();
        try{
            let proc = Gio.Subprocess.new([ctlPath(), verb], Gio.SubprocessFlags.STDERR_PIPE);
            proc.wait_check_async(null, (p,res)=>{
                try{ p.wait_check_finish(res); }
                catch(e){
                    let msg=""; try{ let [,stderr]=p.communicate_utf8(null,null); msg=stderr||String(e); }catch(_){msg=String(e)}
                    this._clearPending(); this._refresh(); this._queued=null;
                    this._actionStatus=elideError(msg);
                    if(this._actionId) GLib.source_remove(this._actionId);
                    this._actionId=GLib.timeout_add(GLib.PRIORITY_DEFAULT, ACTION_MS, ()=>{ this._actionStatus=""; if(this._actionId){GLib.source_remove(this._actionId); this._actionId=0;} this._rebuild(); return GLib.SOURCE_REMOVE; });
                }
                this._busy=false;
                if(this._queued){ let [v,f,o]=this._queued; this._queued=null; this._send(v,f,o); }
                else this._rebuild();
            });
        }catch(e){
            this._busy=false;
            this._actionStatus=elideError(String(e));
            this._rebuild();
        }
    }
    _cycleNoise(){
        if(!this._daemonReachable || !this._connected) return;
        let modes=availableModes(this._supNoise,this._supNoiseOff,this._supAdaptive);
        if(!modes.length) return;
        let at=modes.indexOf(this._noiseMode);
        let nxt = at<0 ? modes[0] : modes[(at+1)%modes.length];
        let verb=noiseModeVerb(nxt); this._send(verb,'noiseMode',nxt);
    }

    _rebuild(){
        // hideWhenDisconnected like Panel.qml visible: !hide || hasAirPods || hasBattery
        let hasBattery = false;
        if(this._daemonReachable){
            if(this._isHeadset) hasBattery=this._headset.level!==LEVEL_UNKNOWN;
            else hasBattery=this._left.level!==LEVEL_UNKNOWN||this._right.level!==LEVEL_UNKNOWN||this._caseBat.level!==LEVEL_UNKNOWN;
        }
        let hasAirPods=this._daemonReachable && this._connected;
        let visible = !this._hideWhenDisconnected || hasAirPods || hasBattery;
        this.visible = visible;

        // label — just battery, no name. The name lives inside the popup.
        if(hasAirPods){
            if(this._isHeadset){
                let bat=levelText(this._headset.level);
                if(this._headset.charging && bat!=="--") bat+=" ⚡";
                this._label.text=bat;
            } else {
                let l=levelText(this._left.level), r=levelText(this._right.level);
                let lDisp=l+(this._left.charging&&l!=="--"?"⚡":"");
                let rDisp=r+(this._right.charging&&r!=="--"?"⚡":"");
                if(l==="--"&&r==="--") this._label.text="--";
                else if(l==="--") this._label.text=rDisp;
                else if(r==="--") this._label.text=lDisp;
                else this._label.text=`L ${lDisp}  R ${rDisp}`;
            }
            this._icon.opacity=255;
        }else if(hasBattery){
            if(this._isHeadset){
                let bat=levelText(this._headset.level);
                this._label.text=bat!=="--"?bat:"";
            } else {
                let l=levelText(this._left.level), r=levelText(this._right.level);
                if(l==="--"&&r==="--") this._label.text="";
                else if(l==="--") this._label.text=r;
                else if(r==="--") this._label.text=l;
                else this._label.text=`L ${l}  R ${r}`;
            }
            this._icon.opacity=180;
        }else if(!this._daemonReachable){
            this._label.text=""; this._icon.opacity=90;
        }else{
            this._label.text=""; this._icon.opacity=90;
        }

        // rebuild popup
        this.menu.removeAll();
        let hdr = this._modelName||this._deviceName|| (this._schemaUnsupported?'Unsupported schema': this._daemonReachable?'Not connected':'librepods is not running');
        let hItem=new PopupMenu.PopupMenuItem(hdr, {reactive:false, style_class:'ubupods-header'});
        hItem.sensitive=false; this.menu.addMenuItem(hItem);
        if(this._actionStatus) { let a=new PopupMenu.PopupMenuItem('⚠ '+this._actionStatus, {reactive:false}); a.sensitive=false; this.menu.addMenuItem(a); }
        else if(this._lastError && this._daemonReachable){ let e=new PopupMenu.PopupMenuItem('⚠ '+this._lastError, {reactive:false}); e.sensitive=false; this.menu.addMenuItem(e); }
        else if(!this._daemonReachable){ let t=new PopupMenu.PopupMenuItem('Start: systemctl --user start librepods.service', {reactive:false}); t.sensitive=false; this.menu.addMenuItem(t); }
        else if(this._daemonReachable && !this._connected && hasBattery){ let t=new PopupMenu.PopupMenuItem('Open the case or connect AirPods', {reactive:false}); t.sensitive=false; this.menu.addMenuItem(t); }

        if(hasBattery){
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            let sec=new PopupMenu.PopupMenuItem('BATTERY', {reactive:false}); sec.sensitive=false; this.menu.addMenuItem(sec);
            if(this._isHeadset){
                let meta=this._headset.charging?'Charging':''; let it=new PopupMenu.PopupMenuItem(`Headphones  ${levelText(this._headset.level)}  ${meta}`.trim(), {reactive:false}); it.sensitive=false; this.menu.addMenuItem(it);
            }else{
                for(let [lbl,pod] of [['Left',this._left],['Right',this._right]]){
                    let low=pod.level!==LEVEL_UNKNOWN&&pod.level<=20&&!pod.charging;
                    let meta=podMeta(pod); let prefix=low?'⚠ ':''; let it=new PopupMenu.PopupMenuItem(`${prefix}${lbl}  ${levelText(pod.level)}  ${meta}`.trim(), {reactive:false}); it.sensitive=false; this.menu.addMenuItem(it);
                }
                let lid=lidText(this._lid)||(this._caseBat.charging?'Charging':''); let it=new PopupMenu.PopupMenuItem(`Case  ${levelText(this._caseBat.level)}  ${lid}`.trim(), {reactive:false}); it.sensitive=false; this.menu.addMenuItem(it);
            }
        }

        let modes=availableModes(this._supNoise,this._supNoiseOff,this._supAdaptive);
        let modesVisible=hasAirPods && modes.length>0;
        if(modesVisible){
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            let sec=new PopupMenu.PopupMenuItem('LISTENING MODE', {reactive:false}); sec.sensitive=false; this.menu.addMenuItem(sec);
            for(let m of modes){
                let name=noiseModeName(m); let active=m===this._noiseMode;
                let it=new PopupMenu.PopupMenuItem(`${active?GLYPH_CHECK+' ': '  '}${name}`);
                it.sensitive=!this._busy; it.connect('activate', ()=> this._send(noiseModeVerb(m),'noiseMode',m)); this.menu.addMenuItem(it);
            }
            if(this._supAdaptive && this._noiseMode===NOISE_ADAPTIVE){
                let it=new PopupMenu.PopupMenuItem(`Adaptive noise  ${this._adaptive}%`, {reactive:false}); it.sensitive=false; this.menu.addMenuItem(it);
                let dec=new PopupMenu.PopupMenuItem('Decrease −5%'); dec.connect('activate', ()=> this._send(`adaptive:${Math.max(0,this._adaptive-5)}`,'adaptiveNoiseLevel', Math.max(0,this._adaptive-5))); this.menu.addMenuItem(dec);
                let inc=new PopupMenu.PopupMenuItem('Increase +5%'); inc.connect('activate', ()=> this._send(`adaptive:${Math.min(100,this._adaptive+5)}`,'adaptiveNoiseLevel', Math.min(100,this._adaptive+5))); this.menu.addMenuItem(inc);
            }
        }
        let caVis=hasAirPods&&this._supCA, oneVis=hasAirPods&&this._supOneBud;
        if(caVis||oneVis){
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            if(caVis){
                let it=new PopupMenu.PopupSwitchMenuItem('Conversation Awareness', this._ca);
                it.sensitive=!this._busy; it.connect('toggled', (o,s)=> this._send(s?'ca:on':'ca:off','conversationalAwareness',s)); this.menu.addMenuItem(it);
            }
            if(oneVis){
                let it=new PopupMenu.PopupSwitchMenuItem('One-Bud ANC', this._oneBud);
                it.sensitive=!this._busy; it.connect('toggled', (o,s)=> this._send(s?'onebud:on':'onebud:off','oneBudANC',s)); this.menu.addMenuItem(it);
            }
        }
        if(hasAirPods){
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            let it=new PopupMenu.PopupMenuItem(`Ear detection: ${earDetectionName(this._ear)}`);
            it.connect('activate', ()=> this._send(earDetectionVerb((this._ear+1)%EAR_BEHAVIOR_COUNT),'earDetectionBehavior',(this._ear+1)%EAR_BEHAVIOR_COUNT));
            this.menu.addMenuItem(it);
        }
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        let cyc=new PopupMenu.PopupMenuItem('Cycle listening mode'); cyc.sensitive=modesVisible; cyc.connect('activate', ()=> this._cycleNoise()); this.menu.addMenuItem(cyc);
        let ref=new PopupMenu.PopupMenuItem('Refresh'); ref.connect('activate', ()=> this._refresh()); this.menu.addMenuItem(ref);
        let dbg=new PopupMenu.PopupMenuItem(statePath(), {reactive:false}); dbg.sensitive=false; this.menu.addMenuItem(dbg);
    }

    destroy(){
        if(this._pollId) GLib.source_remove(this._pollId);
        if(this._pendingId) GLib.source_remove(this._pendingId);
        if(this._actionId) GLib.source_remove(this._actionId);
        if(this._dirMon) this._dirMon.cancel();
        if(this._fileMon) this._fileMon.cancel();
        super.destroy();
    }
});

export default class UbupodsExtension extends Extension {
    enable(){
        this._indicator = new UbupodsIndicator();
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }
    disable(){
        this._indicator.destroy();
        this._indicator=null;
    }
}
