import {native} from "./native";

type Direction="left"|"right"|"up"|"down"|"select";
type Candidate={node:HTMLElement; rect:DOMRect};

const controls="button:not(:disabled), a[href], input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex^='-'])";
const initial="[data-tv-initial],.profile-unlock input,.profile-editor input,.profile-choices .profile-enter,.prisma-nav-links [aria-current=page],.android-player-back";
const shelfSelector=".prisma-cinema-shelves .prisma-shelf,.prisma-cinema-shelves > .home-continue,.prisma-platform-collections > .prisma-shelf";
const rails=".prisma-poster-rail,.home-continue ul,.prisma-providers";
const rows=".prisma-shelf-window,.home-continue ul,.prisma-providers,.prisma-nav,.profile-choices";
const railCard=".prisma-poster,.continue-cover,.prisma-providers li > button";
const excluded="[hidden],[inert],[aria-hidden=true],.menu-leaving,.is-outgoing";
const mainView=".prisma-app[data-tv-view]";

function selectable(node:HTMLElement){
    return !node.matches(".prisma-shelf-edge,[aria-disabled=true]");
}

function scope():ParentNode {
    return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1)
        ?? document.querySelector(".android-player-opening,.profile-unlock,.profile-editor")
        ?? document;
}

function usable(node:HTMLElement) {
    if(node.closest(excluded)||!selectable(node))return false;
    return node.getClientRects().length>0 && getComputedStyle(node).visibility==="visible";
}

function activeControlIsInScope(area:ParentNode) {
    const active=document.activeElement;
    return active instanceof HTMLElement && active.matches(controls) && area.contains(active) &&
        !active.closest(excluded) && (selectable(active)||active.hasAttribute("data-tv-retain-focus"));
}

function textEntry(node:Element|null):node is HTMLInputElement|HTMLTextAreaElement {
    if(node instanceof HTMLTextAreaElement)return !node.disabled&&!node.readOnly;
    return node instanceof HTMLInputElement&&!node.disabled&&!node.readOnly&&
        ["text","password","search","number","email","url","tel"].includes(node.type);
}

function candidates(area:ParentNode,include?:(node:HTMLElement)=>boolean):Candidate[] {
    return Array.from(area.querySelectorAll<HTMLElement>(controls)).flatMap(node=>
        (!include||include(node))&&usable(node)?[{node,rect:focusRect(node)}]:[]);
}

function visibleRailCandidates(rail:HTMLElement):Candidate[] {
    if(!rail.matches(".prisma-poster-rail")||rail.children.length<24)return candidates(rail);
    const card=rail.firstElementChild as HTMLElement|null;
    if(!card)return [];
    const gap=parseFloat(getComputedStyle(rail).columnGap)||0;
    const interval=Math.max(1,card.offsetWidth+gap);
    const first=Math.max(0,Math.floor(rail.scrollLeft/interval)-2);
    const last=Math.min(rail.children.length,first+Math.ceil(rail.clientWidth/interval)+5);
    return Array.from({length:last-first},(_,index)=>rail.children[first+index]).flatMap(node=>candidates(node));
}

function focusRect(node:HTMLElement){
    return (node.matches(railCard)?node.closest("li")??node:node).getBoundingClientRect();
}

function focus(node:HTMLElement,smooth=false) {
    node.focus({preventScroll:true});
    if(node.closest(".prisma-nav"))return;
    if(node.closest("dialog")){
        node.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
        return;
    }
    const rect=focusRect(node);
    const channelResults=node.closest<HTMLElement>(".luma-live-results,.luma-live-regions");
    if(channelResults){
        const frame=channelResults.getBoundingClientRect();
        const top=rect.top<frame.top+12?rect.top-frame.top-12:rect.bottom>frame.bottom-12?rect.bottom-frame.bottom+12:0;
        if(top)channelResults.scrollTop+=top;
        if(frame.bottom>window.innerHeight||frame.top<0)node.scrollIntoView({block:"nearest",inline:"nearest"});
        return;
    }
    const rail=node.closest<HTMLElement>(rails);
    if(rail&&rail.scrollWidth>rail.clientWidth){
        const frame=rail.getBoundingClientRect();
        const left=rect.left<frame.left+10?rect.left-frame.left-12:
            rect.right>frame.right-10?rect.right-frame.right+12:0;
        if(left)rail.scrollBy({left,behavior:smooth?"smooth":"instant"});
    }
    const header=(document.querySelector(".prisma-nav")?.getBoundingClientRect().bottom??0)+14;
    const bottom=window.innerHeight-16;
    const top=rect.top<header?rect.top-header:rect.bottom>bottom?Math.min(rect.top-header,rect.bottom-bottom):0;
    if(top)window.scrollBy({top,behavior:smooth?"smooth":"instant"});
}

type RememberedFocus={node:HTMLElement;key?:string;section?:string};
function focusMemory(node:HTMLElement):RememberedFocus {
    return {node,key:node.dataset.tvKey,section:node.closest(shelfSelector)?.getAttribute("aria-label")??undefined};
}
function discoverRemembered(remembered:RememberedFocus|undefined,view:ParentNode){
    if(!remembered)return;
    if(view.contains(remembered.node)&&usable(remembered.node))return remembered.node;
    if(!remembered.key)return;
    const matches=Array.from(view.querySelectorAll<HTMLElement>("[data-tv-key]"))
        .filter(node=>node.dataset.tvKey===remembered.key&&usable(node));
    return matches.find(node=>node.closest(shelfSelector)?.getAttribute("aria-label")===remembered.section)??matches[0];
}

function clippedHorizontally({node,rect}:Candidate) {
    const row=node.closest(rows);
    if(!row)return false;
    const frame=row.getBoundingClientRect();
    return rect.left>=frame.right-3 || rect.right<=frame.left+3;
}

function next(all:Candidate[], current:Candidate, direction:Exclude<Direction,"select">) {
    const horizontal=direction==="left"||direction==="right";
    const forward=direction==="right"||direction==="down";
    const source=current.rect;
    const cx=source.left+source.width/2, cy=source.top+source.height/2;
    const row=current.node.closest(rows);
    let best:HTMLElement|undefined;
    let distance=Infinity;
    for(const target of all){
        if(target.node===current.node || (!horizontal && clippedHorizontally(target)))continue;
        const rect=target.rect, tx=rect.left+rect.width/2, ty=rect.top+rect.height/2;
        const main=(horizontal?tx-cx:ty-cy)*(forward?1:-1);
        if(main<5)continue;
        if(horizontal && row && target.node.closest(rows)!==row && clippedHorizontally(target))continue;
        const overlap=horizontal ? Math.min(rect.bottom,source.bottom)-Math.max(rect.top,source.top)
            : Math.min(rect.right,source.right)-Math.max(rect.left,source.left);
        const cross=Math.abs(horizontal?ty-cy:tx-cx);
        const edge=horizontal ? forward?rect.left-source.right:source.left-rect.right
            : forward?rect.top-source.bottom:source.top-rect.bottom;
        const score=Math.max(0,edge)+main*.22+cross*(overlap>0?.28:2)
            +(overlap>0?0:64)+(horizontal&&row&&target.node.closest(rows)!==row?100:0);
        if(score<distance){best=target.node;distance=score;}
    }
    return best;
}

function chooseOption(select:HTMLSelectElement) {
    const dialog=document.createElement("dialog");
    dialog.className="luma-release-notice tv-choice-menu";
    dialog.setAttribute("aria-label",select.getAttribute("aria-label")||select.labels?.[0]?.textContent?.trim()||"Elegir opción");
    const heading=document.createElement("h2");
    heading.textContent=dialog.getAttribute("aria-label");
    dialog.append(heading);
    for(const option of select.options){
        if(option.hidden || option.disabled || option.closest("optgroup:disabled"))continue;
        const button=document.createElement("button");
        button.className=option.selected?"btn primary":"btn secondary";
        button.type="button";
        button.textContent=option.label;
        if(option.selected)button.dataset.tvInitial="";
        button.onclick=()=>{
            if(!select.isConnected){dialog.close();return;}
            select.selectedIndex=option.index;
            select.dispatchEvent(new Event("change",{bubbles:true}));
            dialog.close();
        };
        dialog.append(button);
    }
    const cancel=document.createElement("button");
    cancel.className="btn secondary";
    cancel.textContent="Volver";
    cancel.onclick=()=>dialog.close();
    dialog.append(cancel);
    dialog.addEventListener("cancel",()=>dialog.close());
    dialog.addEventListener("close",()=>{dialog.remove();if(select.isConnected)focus(select);},{once:true});
    document.body.append(dialog);
    dialog.showModal();
    const selected=dialog.querySelector<HTMLElement>("[data-tv-initial]")??dialog.querySelector("button");
    if(selected)focus(selected);
}

function openKeyboard(input:HTMLInputElement|HTMLTextAreaElement){
    if(document.querySelector("dialog.tv-text-keyboard[open]"))return;
    const previousInputMode=input.inputMode;
    const numeric=input instanceof HTMLInputElement&&(
        input.type==="number"||["numeric","decimal","tel"].includes(input.inputMode)
    );
    input.inputMode="none";
    const dialog=document.createElement("dialog");
    dialog.className="tv-choice-menu tv-text-keyboard";
    if(numeric)dialog.dataset.keyboardMode="numeric";
    dialog.setAttribute("aria-label","Teclado");
    const title=document.createElement("h2");
    title.textContent=numeric&&input.closest(".profile-unlock")?"PIN del perfil":"Escribir";
    dialog.append(title);
    const previewLabel=document.createElement("p");
    previewLabel.className="tv-text-keyboard-label";
    previewLabel.textContent="Lo que escribes";
    dialog.append(previewLabel);
    const preview=document.createElement("div");
    preview.className="tv-text-keyboard-preview";
    preview.dataset.placeholder="Escribe aquí…";
    preview.setAttribute("role","status");
    preview.setAttribute("aria-label","Texto que estás escribiendo");
    const renderPreview=()=>{
        const value=input.value;
        const start=Math.max(0,Math.min(value.length,input.selectionStart??value.length));
        const end=Math.max(start,Math.min(value.length,input.selectionEnd??start));
        // A four-digit profile PIN is intentionally visible while it is entered;
        // other password fields (API keys, account passwords, etc.) stay masked.
        const visiblePin=input.inputMode==="numeric"&&input.maxLength===4&&value.length<=4;
        const visible=input.type==="password"&&!visiblePin?"•".repeat(value.length):value;
        const before=document.createElement("span");
        before.textContent=visible.slice(0,start);
        const selection=document.createElement("span");
        selection.className="tv-text-keyboard-selection";
        selection.textContent=visible.slice(start,end);
        const caret=document.createElement("span");
        caret.className="tv-text-keyboard-caret";
        caret.textContent="|";
        const after=document.createElement("span");
        after.textContent=visible.slice(end);
        preview.replaceChildren(before,selection,caret,after);
        preview.dataset.empty=String(!value);
    };
    renderPreview();
    const refreshPreview=()=>renderPreview();
    input.addEventListener("input",refreshPreview);
    input.addEventListener("select",refreshPreview);
    dialog.append(preview);
    const grid=document.createElement("div");
    grid.className="tv-text-keyboard-grid";
    const setValue=(value:string)=>{
        const proto=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,"value")?.set?.call(input,value);
        input.dispatchEvent(new Event("input",{bubbles:true}));
    };
    const insert=(value:string)=>{
        const normalized=numeric?value.replace(/\D/g,""):value;
        if(!normalized)return;
        if(input instanceof HTMLInputElement&&["number","email"].includes(input.type)){
            const max=input.maxLength>0?input.maxLength:20_000;
            setValue((input.value+normalized).slice(0,max));
            return;
        }
        const start=input.selectionStart??input.value.length;
        const end=input.selectionEnd??start;
        const max=input.maxLength>0?input.maxLength:20_000;
        const available=Math.max(0,max-(input.value.length-(end-start)));
        const next=normalized.slice(0,available);
        if(!next)return;
        input.setRangeText(next,start,end,"end");
        input.dispatchEvent(new Event("input",{bubbles:true}));
    };
    let uppercase=false;
    const characterKeys:Array<{button:HTMLButtonElement;value:string}>=[];
    const keys=numeric?"1234567890":"1234567890qwertyuiopasdfghjklzxcvbnm-._:/?&=+@%#~";
    for(const key of keys){
        const button=document.createElement("button");
        button.type="button";button.className="btn secondary";button.textContent=key;
        if(characterKeys.length===0)button.dataset.tvInitial="";
        const entry={button,value:key};
        characterKeys.push(entry);
        button.onclick=()=>insert(uppercase&&/^[a-z]$/.test(key)?key.toUpperCase():key);
        grid.append(button);
    }
    dialog.append(grid);
    const actions=document.createElement("div");
    actions.className="tv-text-keyboard-actions";
    const copy=async()=>{
        const start=input.selectionStart??0,end=input.selectionEnd??0;
        const text=start!==end?input.value.slice(start,end):input.value;
        if(!text){preview.dataset.message="No hay texto para copiar";return;}
        try{await native.writeClipboard({text});preview.dataset.message="Copiado";}
        catch{try{await navigator.clipboard.writeText(text);preview.dataset.message="Copiado";}
            catch{preview.dataset.message="No se pudo copiar";}}
    };
    const paste=async()=>{
        try{
            let value=(await native.readClipboard()).text||"";
            if(!value)value=await navigator.clipboard.readText();
            if(numeric)value=value.replace(/\D/g,"");
            if(value)insert(value);
            preview.dataset.message=value?"Pegado":"El portapapeles está vacío";
        }catch{preview.dataset.message="No se pudo pegar";}
    };
    const actionsToAdd:Array<readonly [string,()=>void]>=[
        ["Mayús",()=>{
            uppercase=!uppercase;
            for(const entry of characterKeys)entry.button.textContent=uppercase&&/^[a-z]$/.test(entry.value)?entry.value.toUpperCase():entry.value;
            const shift=actions.querySelector<HTMLButtonElement>("[data-keyboard-shift]");
            shift?.setAttribute("aria-pressed",String(uppercase));
        }],
        ["Espacio",()=>insert(" ")],
        ["Borrar",()=>{
            if(input instanceof HTMLInputElement&&["number","email"].includes(input.type)){
                setValue(input.value.slice(0,-1));
                return;
            }
            const start=input.selectionStart??input.value.length;
            const end=input.selectionEnd??start;
            if(start===end&&start>0)input.setRangeText("",start-1,start,"end");
            else input.setRangeText("",start,end,"end");
            input.dispatchEvent(new Event("input",{bubbles:true}));
        }],
        ["Copiar",()=>{void copy();}],
        ["Pegar",()=>{void paste();}],
        ["Listo",()=>dialog.close()],
    ];
    for(const [label,action] of actionsToAdd.filter(([label])=>!numeric||!["Mayús","Espacio"].includes(label))){
        const button=document.createElement("button");
        button.type="button";button.className=label==="Listo"?"btn primary":"btn secondary";
        button.textContent=label;
        if(label==="Mayús"){
            button.dataset.keyboardShift="";
            button.setAttribute("aria-pressed","false");
        }
        button.onclick=action;actions.append(button);
    }
    dialog.append(actions);
    dialog.addEventListener("keydown",event=>{
        if(event.isComposing)return;
        const key=event.key;
        if((event.ctrlKey||event.metaKey)&&key.toLowerCase()==="a"){
            event.preventDefault();
            if(!(input instanceof HTMLInputElement&&["number","email"].includes(input.type))){
                try{input.setSelectionRange(0,input.value.length);}catch{/* unsupported input type */}
            }
            renderPreview();
            return;
        }
        if((event.ctrlKey||event.metaKey)&&key.toLowerCase()==="c"){
            event.preventDefault();void copy();return;
        }
        if((event.ctrlKey||event.metaKey)&&key.toLowerCase()==="v"){
            event.preventDefault();void paste();return;
        }
        if(event.ctrlKey||event.metaKey||event.altKey)return;
        if(key==="Enter"){
            event.preventDefault();dialog.close();return;
        }
        if(key==="Backspace"||key==="Delete"){
            event.preventDefault();
            const start=input.selectionStart??input.value.length;
            const end=input.selectionEnd??start;
            if(input instanceof HTMLInputElement&&["number","email"].includes(input.type)){
                setValue(input.value.slice(0,-1));
            }else if(key==="Backspace"&&start===end&&start>0){
                input.setRangeText("",start-1,start,"end");input.dispatchEvent(new Event("input",{bubbles:true}));
            }else if(start!==end){
                input.setRangeText("",start,end,"end");input.dispatchEvent(new Event("input",{bubbles:true}));
            }else if(key==="Delete"&&start<input.value.length){
                input.setRangeText("",start,start+1,"end");input.dispatchEvent(new Event("input",{bubbles:true}));
            }
            return;
        }
        if(key.length===1){event.preventDefault();insert(uppercase&&/^[a-z]$/.test(key)?key.toUpperCase():key);}
    });
    dialog.addEventListener("cancel",event=>{event.preventDefault();dialog.close();});
    dialog.addEventListener("close",()=>{
        dialog.remove();
        input.removeEventListener("input",refreshPreview);
        input.removeEventListener("select",refreshPreview);
        input.inputMode=previousInputMode;
        if(input.isConnected)focus(input);
    },{once:true});
    document.body.append(dialog);
    dialog.showModal();
    preview.querySelector(".tv-text-keyboard-caret")?.scrollIntoView({block:"nearest",inline:"nearest"});
    focus(dialog.querySelector<HTMLElement>("[data-tv-initial]")??dialog.querySelector<HTMLElement>("button")!);
}

export function setupTvNavigation() {
    document.documentElement.classList.add("luma-tv");
    document.dispatchEvent(new Event("luma-tv-mode"));
    const railFocus=new WeakMap<HTMLElement,HTMLElement>();
    const viewFocus=new Map<string,RememberedFocus>();
    const getView=()=>document.querySelector<HTMLElement>(mainView);
    document.addEventListener("focusin",event=>{
        const node=event.target;
        if(!(node instanceof HTMLElement))return;
        const view=getView();
        const id=view?.dataset.tvView;
        if(id&&view?.contains(node)&&!node.closest(".prisma-nav,dialog")&&selectable(node)){
            viewFocus.delete(id);
            viewFocus.set(id,focusMemory(node));
            while(viewFocus.size>16)viewFocus.delete(viewFocus.keys().next().value!);
        }
        if(!node.matches(railCard))return;
        const rail=node.closest<HTMLElement>(rails);
        if(rail)railFocus.set(rail,node);
    });
    document.addEventListener("click",event=>{
        const target=event.target instanceof Element?event.target.closest("input,textarea"):null;
        if(textEntry(target)){
            openKeyboard(target);
        }
    },true);
    let scheduled=0;
    function restore(area=scope()){
        scheduled=0;
        const active=document.activeElement;
        if(activeControlIsInScope(area)&&active instanceof HTMLElement&&active.getClientRects().length)return;
        const view=area===document?getView():null;
        const restored=view&&discoverRemembered(viewFocus.get(view.dataset.tvView??""),view);
        if(restored){focus(restored);return;}
        const preferred=Array.from(area.querySelectorAll<HTMLElement>(initial)).find(usable);
        const target=preferred??Array.from(area.querySelectorAll<HTMLElement>(controls)).find(usable);
        if(target)focus(target);
    }
    function schedule(){
        // Catalog rows update often. Avoid scheduling a layout/visibility pass
        // when the remote already has a valid focus target.
        if(!scheduled&&!activeControlIsInScope(scope()))scheduled=requestAnimationFrame(()=>restore());
    }
    new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,attributes:true,
        attributeFilter:["open","inert","hidden","aria-hidden"]});
    schedule();
    window.addEventListener("focus",schedule);

    const reducedMotion=window.matchMedia("(prefers-reduced-motion: reduce)");
    let pressed:HTMLElement|undefined;
    let pressTimer=0;
    function feedback(confirm:boolean){
        try{if(localStorage.getItem("prisma:sound-effects")==="off")return;}catch{}
        void native.remoteFeedback({confirm}).catch(()=>{});
    }
    function confirmControl(node:HTMLElement){
        feedback(true);
        if(reducedMotion.matches)return;
        clearTimeout(pressTimer);
        pressed?.removeAttribute("data-tv-pressed");
        const target=node.closest<HTMLElement>(".continue-card")??node;
        pressed=target;
        target.setAttribute("data-tv-pressed","");
        pressTimer=window.setTimeout(()=>{
            target.removeAttribute("data-tv-pressed");
            pressed=undefined;
        },145);
    }
    Object.assign(window,{lumaTvKey(direction:Direction,repeat=false) {
        const area=scope();
        if(!activeControlIsInScope(area))restore(area);
        const active=document.activeElement;
        if(!(active instanceof HTMLElement))return;
        if(direction==="select"){
            if(!active.matches(controls)||!usable(active))return;
            confirmControl(active);
            if(active instanceof HTMLSelectElement){chooseOption(active);return;}
            if(textEntry(active)){
                openKeyboard(active);
                return "edit";
            }
            active.click();
            schedule();
            return;
        }
        if(!area.contains(active)||(!usable(active)&&!active.hasAttribute("data-tv-retain-focus")))return;
        const smooth=!repeat&&!reducedMotion.matches&&area===document;
        const move=(target:HTMLElement)=>{
            focus(target,smooth);
            if(!repeat&&document.activeElement===target&&target!==active)feedback(false);
        };
        // Keep TV browsing predictable: navigation → search → zones → channels.
        const livePage=document.querySelector<HTMLElement>(".luma-live-page");
        if(livePage&&!active.closest("dialog[open]")){
            const channelSelector=".luma-live-channel";
            const channel=active.closest<HTMLElement>(channelSelector);
            const region=active.closest<HTMLElement>(".luma-live-region");
            const search=livePage.querySelector<HTMLInputElement>(".luma-live-search input");
            const firstChannel=()=>livePage.querySelector<HTMLElement>(channelSelector+'[aria-pressed="true"]')??livePage.querySelector<HTMLElement>(channelSelector);
            const nextChannel=(current:HTMLElement,forward:boolean)=>{
                const rendered=Array.from(livePage.querySelectorAll<HTMLElement>(channelSelector));
                const index=rendered.indexOf(current);
                return index<0?undefined:rendered[index+(forward?1:-1)];
            };
            const selectedRegion=()=>livePage.querySelector<HTMLElement>(".luma-live-region[aria-pressed=true]");
            const regionTargets=()=>candidates(livePage,node=>node.matches(".luma-live-region"));
            if(channel){
                if(direction==="up"||direction==="down"){
                    const target=nextChannel(channel,direction==="down");
                    if(target){move(target);return;}
                    if(direction==="up"){
                        const currentRegion=selectedRegion();
                        if(currentRegion)move(currentRegion);
                        else if(search)move(search);
                        return;
                    }
                    const more=livePage.querySelector<HTMLButtonElement>(".luma-live-more:not(:disabled)");
                    if(more)move(more);
                    return;
                }
                if(direction==="left"){
                    const currentRegion=selectedRegion();
                    if(currentRegion)move(currentRegion);
                    return;
                }
                if(direction==="right")return;
            }else if(region){
                if(direction==="up"||direction==="down"){
                    const target=next(regionTargets(),{node:active,rect:active.getBoundingClientRect()},direction);
                    if(target){move(target);return;}
                    if(direction==="up"&&search)move(search);
                    return;
                }
                if(direction==="right"){
                    const first=firstChannel();
                    if(first)move(first);
                    return;
                }
                if(direction==="left")return;
            }else if(direction==="down"){
                if(active.closest(".prisma-nav")){
                    if(search)move(search);
                    return;
                }
                if(active===search){
                    const first=selectedRegion()||regionTargets()[0]?.node;
                    const target=first??firstChannel();
                    if(target)move(target);
                    return;
                }
                if(livePage.contains(active)){
                    const first=selectedRegion()??firstChannel();
                    if(first)move(first);
                    return;
                }
            }else if(direction==="up"&&active===search){
                const currentNav=document.querySelector<HTMLElement>(".prisma-nav-links [aria-current=page]");
                if(currentNav)move(currentNav);
                return;
            }
        }
        const shelf=active.closest<HTMLElement>(shelfSelector);
        const horizontal=direction==="left"||direction==="right";
        const row=active.closest<HTMLElement>(rails);
        const header=active.closest(".prisma-nav");
        if(header&&horizontal){
            const target=next(candidates(header),{node:active,rect:active.getBoundingClientRect()},direction);
            if(target)move(target);
            return;
        }
        if(header&&direction==="down"){
            const view=document.querySelector(".platform-transition");
            if(!view)return;
            const id=getView()?.dataset.tvView;
            const restored=id&&discoverRemembered(viewFocus.get(id),view);
            if(restored){move(restored);return;}
            const leading=view.querySelector<HTMLElement>(".luma-profile-tools > button,#home-search-input");
            if(leading&&usable(leading)){move(leading);return;}
            const target=Array.from(view.querySelectorAll<HTMLElement>(controls)).find(node=>
                !node.matches(".prisma-shelf-edge")&&node.getBoundingClientRect().top>=header.getBoundingClientRect().bottom-8&&usable(node));
            if(target)move(target);
            return;
        }
        if(horizontal&&row){
            const card=active.closest("li");
            let sibling=direction==="left"?card?.previousElementSibling:card?.nextElementSibling;
            while(sibling){
                const target=sibling.querySelector<HTMLElement>(railCard);
                if(target&&usable(target)){move(target);return;}
                sibling=direction==="left"?sibling.previousElementSibling:sibling.nextElementSibling;
            }
            // Collection links remain available at the start of the row.
            const header=direction==="left"?shelf?.querySelector<HTMLElement>("header button"):null;
            if(header&&usable(header))move(header);
            return;
        }
        const current={node:active,rect:focusRect(active)};
        const grid=active.closest<HTMLElement>(".prisma-poster-grid");
        const gridCard=active.closest("li");
        if(grid&&gridCard){
            const closeCards:Element[]=[gridCard];
            let before=gridCard.previousElementSibling,after=gridCard.nextElementSibling;
            for(let step=0;step<16&&(before||after);step++){
                if(before){closeCards.push(before);before=before.previousElementSibling;}
                if(after){closeCards.push(after);after=after.nextElementSibling;}
            }
            const nearby=closeCards.flatMap(card=>candidates(card));
            const sameLine=horizontal?nearby.filter(({rect})=>
                rect.top<current.rect.bottom&&rect.bottom>current.rect.top):nearby;
            const target=next(sameLine,current,direction);
            if(target){move(target);return;}
            if(horizontal)return;
        }
        const shuffle=document.querySelector<HTMLElement>("[data-tv-shuffle]");
        if(shuffle===active&&!horizontal){
            if(direction==="down"){
                const result=active.closest(".lumine-entry")?.querySelector<HTMLElement>(".lumine-results .prisma-poster");
                if(result&&usable(result)){move(result);return;}
            }
            const section=active.closest(".prisma-cinema-shelves > *");
            let sibling=direction==="down"?section?.nextElementSibling:section?.previousElementSibling;
            while(sibling){
                const target=Array.from(sibling.querySelectorAll<HTMLElement>(controls)).find(usable);
                if(target){move(target);return;}
                sibling=direction==="down"?sibling.nextElementSibling:sibling.previousElementSibling;
            }
        }
        if(shuffle&&usable(shuffle)&&!horizontal&&active!==shuffle){
            // Shuffle sits between shelves and has no poster rail of its own.
            const position=active.compareDocumentPosition(shuffle);
            const before=!!(position&Node.DOCUMENT_POSITION_FOLLOWING);
            const after=!!(position&Node.DOCUMENT_POSITION_PRECEDING);
            const origin=active.closest(".prisma-cinema-shelves > *");
            const shuffleSection=shuffle.closest(".prisma-cinema-shelves > *");
            if((direction==="down"&&before&&origin?.nextElementSibling===shuffleSection)||
                (direction==="up"&&after&&(origin?.previousElementSibling===shuffleSection||origin===shuffleSection))){
                move(shuffle);
                return;
            }
        }
        if(row&&shelf&&!horizontal){
            const related=shelf.parentElement?.closest(".prisma-cinema-shelves,.prisma-platform-collections");
            const list=Array.from(related?.querySelectorAll(shelfSelector)??[]);
            const index=list.indexOf(shelf);
            const step=direction==="up"?-1:1;
            // Only inspect the next two rows, even on an extended browsing page.
            for(let i=index+step;index>=0&&Math.abs(i-index)<=2&&list[i];i+=step){
                const neighbor=list[i];
                const rail=neighbor.querySelector<HTMLElement>(rails);
                if(rail){
                    const boundary=neighbor.getBoundingClientRect();
                    const extra=Array.from(related?.querySelectorAll<HTMLElement>(".lumine-lead .lumine-button,.prisma-more button")??[])
                        .filter(usable).map(node=>({node,rect:focusRect(node)})).filter(({rect})=>direction==="up"?
                            rect.bottom<=current.rect.top&&rect.top>=boundary.bottom:
                            rect.top>=current.rect.bottom&&rect.bottom<=boundary.top);
                    const interstitial=next(extra,current,direction);
                    if(interstitial){move(interstitial);return;}
                    const remembered=railFocus.get(rail);
                    if(remembered&&rail.contains(remembered)&&usable(remembered)){
                        const candidate={node:remembered,rect:focusRect(remembered)};
                        if(next([candidate],current,direction)){move(remembered);return;}
                    }
                    const target=next(visibleRailCandidates(rail),current,direction);
                    if(target){move(target);return;}
                }
            }
        }
        const nearby=new Set<Element>();
        if(shelf){
            nearby.add(shelf);
            const neighbor=direction==="up"?shelf.previousElementSibling:shelf.nextElementSibling;
            if(!horizontal&&neighbor?.matches(shelfSelector))nearby.add(neighbor);
        }else{
            const first=area.querySelector(shelfSelector);
            if(first)nearby.add(first);
        }
        const target=next(candidates(area,node=>{
            if(grid&&grid.contains(node))return false;
            const section=node.closest(shelfSelector);
            if(row&&section===shelf&&node.closest("header"))return false;
            return !section||nearby.has(section);
        }),current,direction);
        if(target)move(target);
    }});
}
