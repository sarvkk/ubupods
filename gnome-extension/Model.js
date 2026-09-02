// Port of omarchy-pods/Model.js — no imports, used by extension.js via import
var NOISE_OFF = 0
var NOISE_ANC = 1
var NOISE_TRANSPARENCY = 2
var NOISE_ADAPTIVE = 3
var LID_OPEN = 0
var LID_CLOSED = 1
var LID_UNKNOWN = 2
var EAR_PAUSE_ONE_OUT = 0
var EAR_PAUSE_BOTH_OUT = 1
var EAR_DISABLED = 2
var SUPPORTED_SCHEMA = 1
var LEVEL_UNKNOWN = -1
var NOISE_UNKNOWN = -1
var EAR_BEHAVIOR_COUNT = 3
var GLYPH_CHECK = "✓"
var MAX_ERROR_CHARS = 140
var ELIDED_ERROR_CHARS = 137
function defaultPod(){return{level:LEVEL_UNKNOWN,charging:false,inEar:false}}
function defaultStatus(){return{ok:false,lastError:"",schemaVersion:0,schemaTooNew:false,connected:false,deviceName:"",modelName:"",isProSeries:false,isHeadset:false,supportsNoiseOff:true,supportsNoiseControl:true,supportsAdaptive:false,supportsConversationalAwareness:false,supportsOneBudANC:false,noiseMode:NOISE_UNKNOWN,adaptiveNoiseLevel:0,oneBudANC:false,conversationalAwareness:false,earDetectionBehavior:EAR_PAUSE_ONE_OUT,lidState:LID_UNKNOWN,left:defaultPod(),right:defaultPod(),caseBattery:{level:LEVEL_UNKNOWN,charging:false},headset:{level:LEVEL_UNKNOWN,charging:false}}}
function intOr(v,f){var n=parseInt(v,10);return isFinite(n)?n:f}
function boolOr(v,f){return v===undefined?f:v===true}
function podFrom(raw){var p=defaultPod();if(!raw||typeof raw!=="object")return p;if(raw.available!==true)return p;p.level=intOr(raw.level,LEVEL_UNKNOWN);p.charging=raw.charging===true;p.inEar=raw.in_ear===true;return p}
function parseStatus(raw){var s=defaultStatus();var t=String(raw||"").trim();if(t===""){s.lastError="The librepods status file is empty";return s}var parsed;try{parsed=JSON.parse(t)}catch(e){s.lastError="Could not read the librepods status file";return s}if(!parsed||typeof parsed!=="object"||parsed.schema_version===undefined){s.lastError="The librepods status file carried no schema_version";return s}s.schemaVersion=intOr(parsed.schema_version,0);if(s.schemaVersion>SUPPORTED_SCHEMA){s.schemaTooNew=true;s.lastError="librepods speaks status schema "+s.schemaVersion+", this panel reads "+SUPPORTED_SCHEMA;return s}s.ok=true;s.connected=parsed.connected===true;s.deviceName=String(parsed.device_name||"");s.modelName=String(parsed.model_name||"");s.isProSeries=parsed.is_pro_series===true;s.isHeadset=parsed.is_headset===true;s.supportsNoiseOff=parsed.supports_noise_off!==false;s.supportsNoiseControl=boolOr(parsed.supports_noise_control,true);s.supportsAdaptive=boolOr(parsed.supports_adaptive,s.isProSeries);s.supportsConversationalAwareness=boolOr(parsed.supports_conversational_awareness,s.isProSeries);s.supportsOneBudANC=boolOr(parsed.supports_one_bud_anc,s.isProSeries);s.noiseMode=intOr(parsed.noise_mode,NOISE_UNKNOWN);s.adaptiveNoiseLevel=intOr(parsed.adaptive_noise_level,0);s.oneBudANC=parsed.one_bud_anc_mode===true;s.conversationalAwareness=parsed.conversational_awareness===true;s.earDetectionBehavior=intOr(parsed.ear_detection_behavior,EAR_PAUSE_ONE_OUT);s.lidState=intOr(parsed.lid_state,LID_UNKNOWN);s.left=podFrom(parsed.left);s.right=podFrom(parsed.right);var cr=podFrom(parsed["case"]);s.caseBattery={level:cr.level,charging:cr.charging};var hr=podFrom(parsed.headset);s.headset={level:hr.level,charging:hr.charging};return s}
function availableModes(a,b,c){if(!a)return[];var m=[];if(b)m.push(NOISE_OFF);m.push(NOISE_TRANSPARENCY);if(c)m.push(NOISE_ADAPTIVE);m.push(NOISE_ANC);return m}
function noiseModeName(x){if(x===NOISE_OFF)return"Off";if(x===NOISE_ANC)return"Noise Cancellation";if(x===NOISE_TRANSPARENCY)return"Transparency";if(x===NOISE_ADAPTIVE)return"Adaptive";return"Unknown"}
function noiseModeVerb(x){var v=["noise:off","noise:anc","noise:transparency","noise:adaptive"];return x>=0&&x<v.length?v[x]:""}
function earDetectionVerb(x){var v=["ear:one","ear:both","ear:off"];return x>=0&&x<v.length?v[x]:""}
function earDetectionName(x){if(x===EAR_PAUSE_ONE_OUT)return"Pause when one is out";if(x===EAR_PAUSE_BOTH_OUT)return"Pause when both are out";if(x===EAR_DISABLED)return"Never pause";return"Unknown"}
function levelText(l){return l===LEVEL_UNKNOWN?"--":String(l)+"%"}
function levelFraction(l){if(l===LEVEL_UNKNOWN)return 0;return Math.max(0,Math.min(100,l))/100}
function lidText(l){if(l===LID_OPEN)return"Open";if(l===LID_CLOSED)return"Closed";return""}
function podMeta(p){if(p.charging)return"Charging";if(p.inEar)return"In ear";return""}
function elideError(t){var v=String(t||"").replace(/\s+/g," ").trim();return v.length>MAX_ERROR_CHARS?v.substring(0,ELIDED_ERROR_CHARS)+"…":v}
