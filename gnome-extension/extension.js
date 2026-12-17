/* Ubupods GNOME Shell extension — Ubuntu 24.04 (GNOME 46)
 * Watches $XDG_STATE_HOME/librepods/status.json, shows top-bar battery + popup.
 * Calls librepods-ctl for controls. No BlueZ polling — file watch + light poll.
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

function batteryIconName(level, charging){
    if(level===LEVEL_UNKNOWN) return 'battery-missing-symbolic';
    if(charging){
        if(level>=90) return 'battery-full-charging-symbolic';
        if(level>=60) return 'battery-good-charging-symbolic';
        if(level>=30) return 'battery-low-charging-symbolic';
        return 'battery-caution-charging-symbolic';
    }
    if(level>=90) return 'battery-full-symbolic';
    if(level>=60) return 'battery-good-symbolic';
    if(level>=30) return 'battery-good-symbolic';
    if(level>=15) return 'battery-low-symbolic';
    if(level>=5) return 'battery-caution-symbolic';
    return 'battery-empty-symbolic';
}
function batteryTone(level, charging){
    if(charging) return 'charging';
    if(level!==LEVEL_UNKNOWN && level<=20) return 'low';
    return 'normal';
}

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
        this._box = new St.BoxLayout({vertical:false, style_class:'panel-status-menu-box ubupods-panel-box'});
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
        this._lastSignature="";

        this._file = Gio.File.new_for_path(statePath());
        this._dirMon=null; this._fileMon=null;
        this._setupMonitors();
        this._refresh();
        // also poll every 2s in case monitor missed; rebuild only when state changed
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
    _stateGone(){
        this._daemonReachable=false; this._connected=false; this._schemaUnsupported=false; this._lastError="";
        this._left=defaultPod(); this._right=defaultPod();
        this._caseBat={level:LEVEL_UNKNOWN,charging:false}; this._headset={level:LEVEL_UNKNOWN,charging:false};
        this._lid=LID_UNKNOWN;
    }
    _applyLine(raw){
        let s=parseStatus(raw);
        if(!s.ok){
            this._daemonReachable=true; this._connected=false;
            this._schemaUnsupported=s.schemaTooNew; this._lastError=s.lastError;
            this._left=defaultPod(); this._right=defaultPod();
            this._caseBat={level:LEVEL_UNKNOWN,charging:false}; this._headset={level:LEVEL_UNKNOWN,charging:false};
            this._lid=LID_UNKNOWN;
            return;
        }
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

    _uiSignature(){
        return JSON.stringify([
            this._daemonReachable, this._connected, this._modelName, this._deviceName,
            this._isPro, this._isHeadset, this._supNoiseOff, this._supNoise, this._supAdaptive,
            this._supCA, this._supOneBud, this._noiseMode, this._adaptive, this._oneBud, this._ca,
            this._ear, this._lid, this._left, this._right, this._caseBat, this._headset,
            this._schemaUnsupported, this._lastError, this._actionStatus, this._busy
        ]);
    }

    _hasBattery(){
        if(!this._daemonReachable) return false;
        if(this._isHeadset) return this._headset.level!==LEVEL_UNKNOWN;
        return this._left.level!==LEVEL_UNKNOWN||this._right.level!==LEVEL_UNKNOWN||this._caseBat.level!==LEVEL_UNKNOWN;
    }

    _topBarState(){
        let hasBattery=this._hasBattery();
        let hasAirPods=this._daemonReachable && this._connected;
        let levels=[], charging=false, low=false;
        if(hasAirPods){
            if(this._isHeadset){
                if(this._headset.level!==LEVEL_UNKNOWN) levels.push(this._headset.level);
                charging=this._headset.charging;
                low=this._headset.level!==LEVEL_UNKNOWN && this._headset.level<=20 && !this._headset.charging;
            }else{
                for(let pod of [this._left,this._right]){
                    if(pod.level!==LEVEL_UNKNOWN) levels.push(pod.level);
                    if(pod.charging) charging=true;
                    if(pod.level!==LEVEL_UNKNOWN && pod.level<=20 && !pod.charging) low=true;
                }
            }
        }else if(hasBattery){
            if(this._isHeadset){ if(this._headset.level!==LEVEL_UNKNOWN) levels.push(this._headset.level); }
            else{
                for(let pod of [this._left,this._right]) if(pod.level!==LEVEL_UNKNOWN) levels.push(pod.level);
                if(!levels.length && this._caseBat.level!==LEVEL_UNKNOWN) levels.push(this._caseBat.level);
            }
        }
        let level = levels.length ? Math.min(...levels) : LEVEL_UNKNOWN;
        return {hasBattery, hasAirPods, level, charging, low};
    }

    _addCard(child){
        let item=new PopupMenu.PopupBaseMenuItem({reactive:false, can_focus:false, style_class:'ubupods-card'});
        child.x_expand=true;
        item.add_child(child);
        this.menu.addMenuItem(item);
        return item;
    }

    _addSectionTitle(text){
        let item=new PopupMenu.PopupBaseMenuItem({reactive:false, can_focus:false, style_class:'ubupods-section-item'});
        item.add_child(new St.Label({text, style_class:'ubupods-section-title', x_align:Clutter.ActorAlign.START}));
        this.menu.addMenuItem(item);
    }

    _addActionRow({iconName, title, subtitle=null, active=false, onClick=null, sensitive=true, styleClass=''}){
        let item=new PopupMenu.PopupBaseMenuItem({
            reactive:sensitive && !!onClick,
            can_focus:sensitive && !!onClick,
            style_class:`ubupods-row${active?' ubupods-row-active':''}${sensitive?'':' ubupods-row-disabled'}${styleClass?' '+styleClass:''}`,
        });
        item.sensitive=sensitive;
        if(!sensitive) item.opacity=140;
        let box=new St.BoxLayout({vertical:false, x_expand:true, y_align:Clutter.ActorAlign.CENTER, style_class:'ubupods-row-box'});
        let icon=new St.Icon({icon_name:iconName, icon_size:16, style_class:`ubupods-row-icon${active?' ubupods-row-icon-active':''}`});
        box.add_child(icon);
        let textBox=new St.BoxLayout({vertical:true, x_expand:true});
        textBox.add_child(new St.Label({text:title, style_class:'ubupods-row-title', x_align:Clutter.ActorAlign.START}));
        if(subtitle) textBox.add_child(new St.Label({text:subtitle, style_class:'ubupods-subtitle ubupods-small', x_align:Clutter.ActorAlign.START}));
        box.add_child(textBox);
        if(active) box.add_child(new St.Icon({icon_name:'object-select-symbolic', icon_size:16, style_class:'ubupods-check'}));
        item.add_child(box);
        if(onClick && sensitive) item.connect('activate', ()=> onClick());
        this.menu.addMenuItem(item);
        return item;
    }

    _addBatteryRow(name, level, charging, meta){
        let row=new St.BoxLayout({vertical:false, x_expand:true, y_align:Clutter.ActorAlign.CENTER, style_class:'ubupods-batt-row'});
        let tone=batteryTone(level, charging);
        row.add_child(new St.Icon({icon_name:batteryIconName(level, charging), icon_size:16,
            style_class:`ubupods-batt-icon ubupods-batt-icon-${tone}`}));
        let nameBox=new St.BoxLayout({vertical:true, style_class:'ubupods-batt-namebox'});
        nameBox.add_child(new St.Label({text:name, style_class:'ubupods-batt-name', x_align:Clutter.ActorAlign.START}));
        if(meta) nameBox.add_child(new St.Label({text:meta, style_class:'ubupods-subtitle ubupods-small', x_align:Clutter.ActorAlign.START}));
        row.add_child(nameBox);

        let frac=level===LEVEL_UNKNOWN?0:Math.max(0,Math.min(100,level))/100;
        let track=new St.BoxLayout({vertical:false, style_class:'ubupods-bar-track', y_align:Clutter.ActorAlign.CENTER});
        let width=level===LEVEL_UNKNOWN?0:Math.max(2, Math.round(104*frac));
        if(level!==LEVEL_UNKNOWN){
            let fill=new St.Widget({style_class:`ubupods-bar-fill ubupods-bar-${tone}`, style:`width: ${width}px;`});
            track.add_child(fill);
        }
        row.add_child(track);

        let pct=new St.Label({text:levelText(level), style_class:`ubupods-batt-pct ubupods-pct-${tone}`});
        row.add_child(pct);
        return row;
    }

    _rebuild(){
        let sig=this._uiSignature();
        if(sig===this._lastSignature) return;
        this._lastSignature=sig;

        // hideWhenDisconnected like Panel.qml visible: !hide || hasAirPods || hasBattery
        let hasBattery=this._hasBattery();
        let hasAirPods=this._daemonReachable && this._connected;
        let visible = !this._hideWhenDisconnected || hasAirPods || hasBattery;
        this.visible = visible;

        // top-bar compact label: headphones icon + lowest known percentage
        let top=this._topBarState();
        this._label.remove_style_class_name('ubupods-label-low');
        this._label.remove_style_class_name('ubupods-label-charging');
        if(top.level!==LEVEL_UNKNOWN){
            this._label.text=levelText(top.level);
            if(top.charging) this._label.add_style_class_name('ubupods-label-charging');
            if(top.low) this._label.add_style_class_name('ubupods-label-low');
        }else if(top.hasAirPods){
            this._label.text='--';
        }else{
            this._label.text='';
        }
        this._icon.opacity = top.hasAirPods ? 255 : (top.hasBattery ? 200 : (this._daemonReachable ? 130 : 90));

        // rebuild popup
        this.menu.removeAll();

        // ----- header card -----
        let headerRow=new St.BoxLayout({vertical:false, x_expand:true, y_align:Clutter.ActorAlign.CENTER, style_class:'ubupods-header-row'});
        let hdrIcon=this._isHeadset?'audio-headset-symbolic':'audio-headphones-symbolic';
        headerRow.add_child(new St.Bin({
            style_class:`ubupods-badge${hasAirPods?'':' ubupods-badge-off'}`,
            x_align:Clutter.ActorAlign.CENTER,
            y_align:Clutter.ActorAlign.CENTER,
            child:new St.Icon({icon_name:hdrIcon, icon_size:22, style_class:'ubupods-badge-icon'}),
        }));
        let hdrText=new St.BoxLayout({vertical:true, x_expand:true, y_align:Clutter.ActorAlign.CENTER});
        let titleText=this._modelName||this._deviceName|| (this._schemaUnsupported?'Unsupported schema': this._daemonReachable?'AirPods':'librepods is not running');
        hdrText.add_child(new St.Label({text:titleText, style_class:'ubupods-title', x_align:Clutter.ActorAlign.START}));
        let subBits=[];
        if(this._deviceName && this._deviceName!==titleText) subBits.push(this._deviceName);
        if(this._daemonReachable) subBits.push(this._connected?'Connected':'Disconnected');
        else subBits.push('Daemon offline');
        let subRow=new St.BoxLayout({vertical:false, y_align:Clutter.ActorAlign.CENTER, style_class:'ubupods-sub-row'});
        subRow.add_child(new St.Widget({style_class:`ubupods-dot${hasAirPods?' ubupods-dot-on':''}`, y_align:Clutter.ActorAlign.CENTER}));
        subRow.add_child(new St.Label({text:subBits.join(' · '), style_class:'ubupods-subtitle', x_align:Clutter.ActorAlign.START}));
        hdrText.add_child(subRow);
        headerRow.add_child(hdrText);
        let refreshBtn=new St.Button({
            style_class:'ubupods-refresh-btn',
            can_focus:false,
            y_align:Clutter.ActorAlign.START,
            accessible_name:'Refresh',
            child:new St.Icon({icon_name:'view-refresh-symbolic', icon_size:14}),
        });
        refreshBtn.connect('clicked', ()=>{ this._lastSignature=''; this._refresh(); });
        headerRow.add_child(refreshBtn);
        this._addCard(headerRow);

        if(this._actionStatus)
            this._addActionRow({iconName:'dialog-warning-symbolic', title:this._actionStatus, sensitive:false, styleClass:'ubupods-error-row'});
        else if(this._lastError && this._daemonReachable)
            this._addActionRow({iconName:'dialog-warning-symbolic', title:this._lastError, sensitive:false, styleClass:'ubupods-error-row'});
        else if(!this._daemonReachable)
            this._addActionRow({iconName:'dialog-information-symbolic', title:'Start the daemon', subtitle:'systemctl --user start librepods.service', sensitive:false});
        else if(this._daemonReachable && !this._connected && hasBattery)
            this._addActionRow({iconName:'dialog-information-symbolic', title:'Open the case or connect AirPods', sensitive:false});

        // ----- battery card -----
        if(hasBattery){
            let battBox=new St.BoxLayout({vertical:true, x_expand:true, style_class:'ubupods-batt-box'});
            if(this._isHeadset){
                let meta=this._headset.charging?'Charging':'';
                battBox.add_child(this._addBatteryRow('Headphones', this._headset.level, this._headset.charging, meta));
            }else{
                for(let [lbl,pod] of [['Left',this._left],['Right',this._right]]){
                    battBox.add_child(this._addBatteryRow(lbl, pod.level, pod.charging, podMeta(pod)));
                }
                let lid=lidText(this._lid);
                let meta=lid||(this._caseBat.charging?'Charging':'');
                battBox.add_child(this._addBatteryRow('Case', this._caseBat.level, this._caseBat.charging, meta));
            }
            this._addCard(battBox);
        }

        // ----- listening modes -----
        let modes=availableModes(this._supNoise,this._supNoiseOff,this._supAdaptive);
        let modesVisible=hasAirPods && modes.length>0;
        if(modesVisible){
            this._addSectionTitle('LISTENING MODE');
            let iconMap={
                [NOISE_OFF]:'audio-volume-muted-symbolic',
                [NOISE_TRANSPARENCY]:'audio-volume-low-symbolic',
                [NOISE_ADAPTIVE]:'audio-volume-medium-symbolic',
                [NOISE_ANC]:'audio-volume-high-symbolic',
            };
            for(let m of modes){
                this._addActionRow({
                    iconName:iconMap[m]||'audio-volume-medium-symbolic',
                    title:noiseModeName(m),
                    active:m===this._noiseMode,
                    sensitive:!this._busy,
                    onClick:()=>this._send(noiseModeVerb(m),'noiseMode',m),
                    styleClass:'ubupods-mode-row',
                });
            }
            if(this._supAdaptive && this._noiseMode===NOISE_ADAPTIVE){
                let row=new PopupMenu.PopupBaseMenuItem({reactive:false, can_focus:false, style_class:'ubupods-row ubupods-adaptive-row'});
                let box=new St.BoxLayout({vertical:false, x_expand:true, y_align:Clutter.ActorAlign.CENTER, style_class:'ubupods-adaptive-box'});
                box.add_child(new St.Icon({icon_name:'audio-volume-medium-symbolic', icon_size:16, style_class:'ubupods-row-icon'}));
                box.add_child(new St.Label({text:'Adaptive level', style_class:'ubupods-row-title', x_expand:true, x_align:Clutter.ActorAlign.START}));
                let dec=new St.Button({label:'−', style_class:'ubupods-step-btn', can_focus:false, reactive:!this._busy});
                dec.connect('clicked', ()=>this._send(`adaptive:${Math.max(0,this._adaptive-5)}`,'adaptiveNoiseLevel',Math.max(0,this._adaptive-5)));
                box.add_child(dec);
                box.add_child(new St.Label({text:`${this._adaptive}%`, style_class:'ubupods-adaptive-value'}));
                let inc=new St.Button({label:'+', style_class:'ubupods-step-btn', can_focus:false, reactive:!this._busy});
                inc.connect('clicked', ()=>this._send(`adaptive:${Math.min(100,this._adaptive+5)}`,'adaptiveNoiseLevel',Math.min(100,this._adaptive+5)));
                box.add_child(inc);
                row.add_child(box);
                this.menu.addMenuItem(row);
            }
        }

        // ----- features -----
        let caVis=hasAirPods&&this._supCA, oneVis=hasAirPods&&this._supOneBud;
        if(caVis||oneVis){
            this._addSectionTitle('FEATURES');
            if(caVis){
                let it=new PopupMenu.PopupSwitchMenuItem('Conversation Awareness', this._ca, {style_class:'ubupods-switch'});
                it.sensitive=!this._busy; it.connect('toggled', (o,s)=> this._send(s?'ca:on':'ca:off','conversationalAwareness',s)); this.menu.addMenuItem(it);
            }
            if(oneVis){
                let it=new PopupMenu.PopupSwitchMenuItem('One-Bud ANC', this._oneBud, {style_class:'ubupods-switch'});
                it.sensitive=!this._busy; it.connect('toggled', (o,s)=> this._send(s?'onebud:on':'onebud:off','oneBudANC',s)); this.menu.addMenuItem(it);
            }
        }

        // ----- ear detection -----
        if(hasAirPods){
            let earIcons={
                [EAR_PAUSE_ONE_OUT]:'media-playback-pause-symbolic',
                [EAR_PAUSE_BOTH_OUT]:'media-playback-stop-symbolic',
                [EAR_DISABLED]:'media-playback-start-symbolic',
            };
            this._addSectionTitle('EAR DETECTION');
            this._addActionRow({
                iconName:earIcons[this._ear]||'media-playback-pause-symbolic',
                title:'When buds come out',
                subtitle:earDetectionName(this._ear),
                onClick:()=>this._send(earDetectionVerb((this._ear+1)%EAR_BEHAVIOR_COUNT),'earDetectionBehavior',(this._ear+1)%EAR_BEHAVIOR_COUNT),
                sensitive:!this._busy,
            });
        }

        // ----- footer -----
        if(modesVisible){
            this._addSectionTitle('QUICK ACTIONS');
            this._addActionRow({
                iconName:'media-playlist-shuffle-symbolic',
                title:'Cycle listening mode',
                subtitle:'Or right-click the top bar icon',
                onClick:()=>this._cycleNoise(),
                sensitive:!this._busy,
                styleClass:'ubupods-footer-row',
            });
        }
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
