"use strict";Object.defineProperties(exports,{__esModule:{value:!0},[Symbol.toStringTag]:{value:"Module"}});const t=require("solid-js/web"),X=require("node:child_process"),j=require("node:fs"),x=require("node:os"),N=require("node:path"),a=require("effect"),p=require("solid-js"),Z=require("solid-js/store"),C=require("@opencode/plugin/gui"),Q=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none">
  <circle cx="8" cy="8" r="6.5" stroke="currentColor" />
  <path d="M5.5 4.5v4a2.5 2.5 0 0 0 5 0v-4" stroke="currentColor" stroke-linecap="round" />
</svg>`,Y=`# Generic UE editor build/launch helper bundled with the ue-build-button OpenCode plugin.
# Engine discovery mirrors the project-local Scripts/UeCore/lib/Common-UeProject.ps1 logic.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectRoot,
    [switch]$Open
)

$ErrorActionPreference = "Stop"
$Configuration = "Development"
$Platform = "Win64"

function Test-UeRoot {
    param([string]$Root)
    return [bool]$Root -and (Test-Path -LiteralPath (Join-Path $Root "Engine\\Binaries\\Win64\\UnrealEditor.exe"))
}

function Get-EngineAssociationFromUproject {
    param([string]$UprojectPath)
    try {
        $Json = Get-Content -LiteralPath $UprojectPath -Raw | ConvertFrom-Json
        if ($Json.EngineAssociation) { return [string]$Json.EngineAssociation }
    }
    catch { }
    return ""
}

function Get-UeRootFromRegistry {
    param([string]$PreferredVersion = "")
    $IsGuid = $PreferredVersion -match '^\\{[0-9A-Fa-f\\-]+\\}$'
    if (-not $IsGuid) {
        foreach ($KeyPath in @(
                "HKLM:\\SOFTWARE\\EpicGames\\Unreal Engine",
                "HKLM:\\SOFTWARE\\WOW6432Node\\EpicGames\\Unreal Engine"
            )) {
            if (-not (Test-Path -LiteralPath $KeyPath)) { continue }
            foreach ($subKey in Get-ChildItem -LiteralPath $KeyPath -ErrorAction SilentlyContinue) {
                $sub = Get-ItemProperty -LiteralPath $subKey.PSPath -ErrorAction SilentlyContinue
                if ($sub.InstalledDirectory -and (Test-UeRoot $sub.InstalledDirectory)) {
                    return $sub.InstalledDirectory.TrimEnd('\\')
                }
            }
        }
    }
    $BuildsKey = "HKCU:\\SOFTWARE\\Epic Games\\Unreal Engine\\Builds"
    if (Test-Path -LiteralPath $BuildsKey) {
        $Props = Get-ItemProperty -LiteralPath $BuildsKey
        if ($IsGuid) {
            $GuidPath = [string]$Props.$PreferredVersion
            if ($GuidPath -and (Test-UeRoot $GuidPath)) { return $GuidPath.TrimEnd('\\') }
            return $null
        }
        $Candidates = $Props.PSObject.Properties |
            Where-Object { $_.Name -notin @("PSPath", "PSParentPath", "PSChildName", "PSDrive", "PSProvider") } |
            ForEach-Object { [string]$_.Value } |
            Where-Object { $_ -and (Test-UeRoot $_) }
        if ($PreferredVersion) {
            $Match = $Candidates | Where-Object { $_ -match [regex]::Escape($PreferredVersion) } | Select-Object -First 1
            if ($Match) { return $Match.TrimEnd('\\') }
        }
        $Preferred = $Candidates | Where-Object { $_ -match "UE_5\\." } | Select-Object -First 1
        if ($Preferred) { return $Preferred.TrimEnd('\\') }
        if ($Candidates) { return ($Candidates | Select-Object -First 1).TrimEnd('\\') }
    }
    return $null
}

function Test-EditorRunningForProject {
    param([string]$Uproject)
    $ProjectLeaf = [System.IO.Path]::GetFileNameWithoutExtension($Uproject)
    $Processes = Get-CimInstance Win32_Process -Filter "Name='UnrealEditor.exe' OR Name='UnrealEditor-Win64-DebugGame.exe'" -ErrorAction SilentlyContinue
    foreach ($Proc in $Processes) {
        if ($Proc.CommandLine -and ($Proc.CommandLine -like "*$ProjectLeaf*")) { return $true }
    }
    return $false
}

function Test-UbtLogLiveCodingBlocked {
    $UbtLog = Join-Path $env:LOCALAPPDATA "UnrealBuildTool\\Log.txt"
    if (-not (Test-Path -LiteralPath $UbtLog)) { return $false }
    return [bool](Select-String -LiteralPath $UbtLog -Pattern "Unable to build while Live Coding is active" -SimpleMatch -Quiet)
}

$Root = (Resolve-Path -LiteralPath $ProjectRoot).Path
$Uproject = Get-ChildItem -LiteralPath $Root -Filter "*.uproject" -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notmatch '\\.tmp$' } | Select-Object -First 1
if (-not $Uproject) { throw "No .uproject found in: $Root" }
$UprojectPath = $Uproject.FullName
$ProjectName = [System.IO.Path]::GetFileNameWithoutExtension($UprojectPath)

$EditorTarget = "\${ProjectName}Editor"
$TargetFiles = Get-ChildItem -LiteralPath (Join-Path $Root "Source") -Recurse -Filter "*Editor.Target.cs" -File -ErrorAction SilentlyContinue
foreach ($File in $TargetFiles) {
    $Base = [System.IO.Path]::GetFileNameWithoutExtension($File.Name)
    if ($Base -match '^(.+)Editor$') { $EditorTarget = $Matches[1] + "Editor"; break }
}

$Association = Get-EngineAssociationFromUproject -UprojectPath $UprojectPath
$UeRoot = Get-UeRootFromRegistry -PreferredVersion $Association
if (-not $UeRoot) { throw "Build engine not found. Register the project's EngineAssociation in Epic Launcher." }
Write-Host "Build engine: $UeRoot"

$BuildBat = Join-Path $UeRoot "Engine\\Build\\BatchFiles\\Build.bat"
Write-Host "Building $EditorTarget $Platform $Configuration ..."
& $BuildBat $EditorTarget $Platform $Configuration "-Project=$UprojectPath" -WaitMutex
if ($LASTEXITCODE -eq 0) {
    Write-Host "Build OK."
}
elseif ($LASTEXITCODE -eq 6 -and (Test-UbtLogLiveCodingBlocked)) {
    # Reuse the project's own Live Coding helper when it ships one; otherwise tell the user how to fix.
    $Helper = Join-Path $Root "Scripts\\UeCore\\trigger-ue-live-coding.ps1"
    if ((Test-EditorRunningForProject -Uproject $UprojectPath) -and (Test-Path -LiteralPath $Helper)) {
        & $Helper -UprojectPath $UprojectPath
        if ($LASTEXITCODE -eq 0) {
            Write-Host "Live Coding compile triggered in editor."
        }
        else {
            throw "Build failed (exit 6, Live Coding active)."
        }
    }
    else {
        throw "Build failed (exit 6, Live Coding active). Close the editor, or press Ctrl+Alt+F11 in it, then build again."
    }
}
else {
    throw "Build failed (exit $LASTEXITCODE)."
}

if ($Open) {
    if (Test-EditorRunningForProject -Uproject $UprojectPath) {
        Write-Host "Editor already running for $ProjectName - skipping launch."
    }
    else {
        $EditorExe = Join-Path $UeRoot "Engine\\Binaries\\Win64\\UnrealEditor.exe"
        if (-not (Test-Path -LiteralPath $EditorExe)) { throw "Editor executable not found: $EditorExe" }
        Write-Host "Launching UnrealEditor.exe ..."
        Start-Process -FilePath $EditorExe -ArgumentList "\`"$UprojectPath\`"", "-skipcompile"
    }
}`;var ee=t.template('<div style="display:flex;gap:8px;align-items:flex-start;padding:6px 12px;cursor:pointer;border-bottom:1px solid rgba(128,128,128,0.15)"><span></span><div style=min-width:0><div style=font-size:12px;font-weight:600>:<span style=opacity:0.6;font-weight:400> </span></div><div style=font-size:12px;opacity:0.85;white-space:pre-wrap>'),te=t.template('<div style=display:flex;flex-direction:column;height:100%;min-height:320px><div style="flex:none;display:flex;gap:12px;align-items:center;padding:8px 12px;border-bottom:1px solid rgba(128,128,128,0.2);font-size:12px"><span style=color:#e5534b;font-weight:600> </span><span style=color:#d29922;font-weight:600> </span><span style=opacity:0.7></span><span style=flex:1></span></div><div style=flex:1;overflow:auto>'),ne=t.template("<pre style=margin:0;padding:12px;font-size:12px;line-height:1.5;white-space:pre-wrap>"),re=t.template("<div style=padding:12px;font-size:12px;opacity:0.7>");const B=C.Ipc.define({id:"ue-build-button.api",methods:{isUeProject:{input:a.Schema.String,output:a.Schema.Boolean},build:{input:a.Schema.Struct({directory:a.Schema.String,open:a.Schema.Boolean}),output:a.Schema.Struct({ok:a.Schema.Boolean,code:a.Schema.Number,tail:a.Schema.String})},output:{input:a.Schema.Struct({}),output:a.Schema.Struct({running:a.Schema.Boolean,text:a.Schema.String})}}}),k={title:"编译",build:"编译",buildOpen:"编译并打开",running:"编译中…",ok:"编译成功",okOpen:"编译成功，编辑器已启动",fail:"编译失败",busy:"已有编译任务在进行",logTitle:"编译输出",errors:"错误",warnings:"警告",raw:"原始日志",list:"问题列表",noIssues:"无错误 / 警告",pick:"选择编译方式"};function ie(e){const c=[];for(const g of e.split(/\r?\n/)){const o=g.match(/^(.*?)[(:](\d+)(?:,\d+)?\)?:\s*(error|warning|fatal error)\s+([A-Za-z]+\d+):\s*(.*)$/);o&&c.push({severity:o[3]==="warning"?"warning":"error",file:o[1].trim(),line:Number(o[2]),code:o[4],message:o[5].trim()})}return c}let W=!1,w="";const oe=C.Plugin.define({icons:{ue:Q},i18n:{en:k,zh:k,"zh-CN":k},setup(e){const[c,g]=Z.createStore({}),[o,S]=p.createSignal(!1),[T,L]=p.createSignal(0),y=setInterval(()=>L(n=>n+1),1e3),i=n=>{c[n]===void 0&&e.main(B).isUeProject(n).then(s=>g(n,s)).catch(()=>g(n,!1))},H=()=>{const n=e.sessions.current();if(n)return n.directory;if(!e.router.path().startsWith("/new-session"))return;const s=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let d;for(;d=s.nextNode();){const m=(d.nodeValue||"").trim();if(!/^[A-Za-z]:[\\/]/.test(m)||m.length<4)continue;const P=d.parentElement;if(!P)continue;const b=P.getBoundingClientRect();if(!(b.left<250||b.width===0))return m}},I=()=>{const[n,s]=p.createSignal(""),[d,m]=p.createSignal(!0),[P,b]=p.createSignal(!0);let l;const R=async()=>{try{const r=await e.main(B).output({});s(r.text),m(r.running),l&&(l.scrollTop=l.scrollHeight)}catch(r){s("output() 调用失败: "+String(r))}},K=setInterval(R,1e3);R(),p.onCleanup(()=>clearInterval(K));const F=()=>ie(n()),G=()=>F().filter(r=>r.severity==="error"),q=()=>F().filter(r=>r.severity==="warning"),J=r=>{const u=e.screen.current(),h=e.sessions.current()?.directory??"";if(!u)return;const E=r.file.startsWith(h)?r.file.slice(h.length).replace(/^[\\/]+/,""):r.file;u.file.sync(E),u.file.selection.set(E,{startLine:r.line,endLine:r.line})},z=r=>(()=>{var u=ee(),h=u.firstChild,E=h.nextSibling,$=E.firstChild,_=$.firstChild,v=_.nextSibling;v.firstChild;var U=$.nextSibling;return u.$$click=()=>J(r.d),t.insert($,()=>r.d.file.split(/[\\/]/).pop(),_),t.insert($,()=>r.d.line,v),t.insert(v,()=>r.d.code,null),t.insert(U,()=>r.d.message),t.effect(O=>t.style(h,"flex:none;margin-top:3px;width:8px;height:8px;border-radius:50%;background:"+(r.d.severity==="error"?"#e5534b":"#d29922"),O)),u})();return(()=>{var r=te(),u=r.firstChild,h=u.firstChild,E=h.firstChild,$=h.nextSibling,_=$.firstChild,v=$.nextSibling;v.nextSibling;var U=u.nextSibling;t.insert(h,()=>e.t("errors"),E),t.insert(h,()=>G().length,null),t.insert($,()=>e.t("warnings"),_),t.insert($,()=>q().length,null),t.insert(v,(()=>{var f=t.memo(()=>!!d());return()=>f()?e.t("running"):t.memo(()=>!!G().length)()?e.t("fail"):e.t("ok")})()),t.insert(u,t.createComponent(e.ui.Button,{size:"small",variant:"ghost",onClick:()=>b(!P()),get children(){return t.memo(()=>!!P())()?e.t("list"):e.t("raw")}}),null);var O=l;return typeof O=="function"?t.use(O,U):l=U,t.insert(U,t.createComponent(p.Show,{get when(){return!P()},get fallback(){return(()=>{var f=ne();return t.insert(f,n),f})()},get children(){return t.createComponent(p.Show,{get when(){return F().length},get fallback(){return(()=>{var f=re();return t.insert(f,(()=>{var V=t.memo(()=>!!d());return()=>V()?e.t("running"):e.t("noIssues")})()),f})()},get children(){return t.createComponent(p.For,{get each(){return F()},children:f=>t.createComponent(z,{d:f})})}})}})),r})()},A=(n,s)=>{const d=e.sessions.current(),m=s??d?.directory;if(!m||o())return;S(!0),d?e.layout.open(`${e.id}:log`,d):e.dialogs.open(()=>t.createComponent(I,{}));const P=e.toast.show({variant:"loading",title:e.t("running"),persistent:!0}),b=(l,R)=>{P.dismiss(),S(!1),l?e.toast.show({variant:"success",title:n?e.t("okOpen"):e.t("ok")}):e.toast.show({variant:"error",title:e.t("fail"),description:R,duration:15e3})};e.main(B).build({directory:m,open:n}).then(l=>b(l.ok,l.tail)).catch(l=>b(!1,String(l)))},M=n=>(C.createKeyed(()=>n.session.directory,s=>i(s)),t.createComponent(p.Show,{get when(){return c[n.session.directory]},get children(){return t.createComponent(e.ui.Menu,{get label(){return e.t("title")},trigger:"icon",get icon(){return e.icons.ue},placement:"bottom-end",get disabled(){return o()},get items(){return[{label:e.t("build"),onSelect:()=>A(!1)},{label:e.t("buildOpen"),onSelect:()=>A(!0)}]}})}}));e.add(C.Slot,{at:"session.header",order:10,render:n=>t.createComponent(M,{get session(){return n.session}})}),e.add(C.TitlebarItem,()=>{if(T(),e.sessions.current())return;const n=H();if(n&&(i(n),!!c[n]))return{id:"build",label:e.t("title"),icon:e.icons.ue,busy:o(),run:()=>{e.dialogs.select({title:e.t("pick"),options:[{title:e.t("build"),value:"build"},{title:e.t("buildOpen"),value:"open"}]}).then(s=>{s&&A(s==="open",n)})}}});const D={id:"log",get title(){return e.t("logTitle")},closable:"hover",fallback:!0};return e.add(C.Panel,{id:"log",region:"side",list:n=>n.open.includes("log")?[D]:[],render:()=>t.createComponent(I,{})}),()=>clearInterval(y)},main(e){e.provide(B,{isUeProject:async c=>{try{return j.readdirSync(c).some(g=>g.endsWith(".uproject")&&!g.endsWith(".tmp"))}catch{return!1}},output:async()=>({running:W,text:w}),build:async({directory:c,open:g})=>{if(W)return{ok:!1,code:-1,tail:k.busy};W=!0,w="";try{const o=N.join(x.tmpdir(),"ue-build-button-build.ps1");j.writeFileSync(o,Y);const S=N.join(x.tmpdir(),"ue-build-button-last.log");return j.writeFileSync(S,""),await new Promise(T=>{const L=["-NoProfile","-ExecutionPolicy","Bypass","-File",o,"-ProjectRoot",c];g&&L.push("-Open");const y=X.spawn("powershell.exe",L,{cwd:c,windowsHide:!0});y.stdout.on("data",i=>{w+=i,j.appendFileSync(S,i)}),y.stderr.on("data",i=>{w+=i,j.appendFileSync(S,i)}),y.on("error",i=>{w+=String(i),T({ok:!1,code:-1,tail:String(i)})}),y.on("close",i=>T({ok:i===0,code:i??-1,tail:w.trim().split(/\r?\n/).slice(-12).join(`
`)}))})}finally{W=!1}}})}});t.delegateEvents(["click"]);exports.default=oe;
