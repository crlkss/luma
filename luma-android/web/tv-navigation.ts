type Direction="left"|"right"|"up"|"down"|"select";
type Candidate={node:HTMLElement; rect:DOMRect};

const controls="button:not(:disabled), a[href], input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex^='-'])";
const rows=".prisma-shelf-window,.home-continue ul,.prisma-nav,.profile-choices";
const initial="[data-tv-initial],.profile-unlock input,.profile-editor input,.profile-choices .profile-enter,.prisma-nav-links [aria-current=page],.android-player-back";
const shelfSelector=".prisma-cinema-shelves > .prisma-shelf";
const suppressedFocus=new WeakSet<HTMLElement>();

function scope():ParentNode {
    return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1)
        ?? document.querySelector(".android-player-opening,.profile-unlock,.profile-editor")
        ?? document;
}

function usable(node:HTMLElement) {
    if (node.closest("[hidden],[inert],[aria-hidden=true],.menu-leaving,.is-outgoing") ||
        node.matches(".prisma-shelf-edge,[aria-disabled=true]")) return false;
    return node.getClientRects().length>0 && getComputedStyle(node).visibility==="visible";
}

function textEntry(node:Element|null):node is HTMLInputElement|HTMLTextAreaElement {
    if(node instanceof HTMLTextAreaElement)return !node.disabled&&!node.readOnly;
    return node instanceof HTMLInputElement&&!node.disabled&&!node.readOnly&&
        ["text","password","search","number","email","url","tel"].includes(node.type);
}

function candidates(area:ParentNode,include?:(node:HTMLElement)=>boolean):Candidate[] {
    return Array.from(area.querySelectorAll<HTMLElement>(controls)).flatMap(node=>
        (!include||include(node))&&usable(node)?[{node,rect:node.getBoundingClientRect()}]:[]);
}

function focus(node:HTMLElement) {
    node.focus({preventScroll:true});
    node.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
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
    input.inputMode="none";
    const dialog=document.createElement("dialog");
    dialog.className="tv-choice-menu tv-text-keyboard";
    dialog.setAttribute("aria-label","Teclado");
    const title=document.createElement("h2");
    title.textContent="Escribir";
    dialog.append(title);
    const grid=document.createElement("div");
    grid.className="tv-text-keyboard-grid";
    const setValue=(value:string)=>{
        const proto=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,"value")?.set?.call(input,value);
        input.dispatchEvent(new Event("input",{bubbles:true}));
    };
    const insert=(value:string)=>{
        input.focus({preventScroll:true});
        if(input instanceof HTMLInputElement&&input.type==="number"){
            setValue(input.value+value);
            return;
        }
        const start=input.selectionStart??input.value.length;
        const end=input.selectionEnd??start;
        input.setRangeText(value,start,end,"end");
        input.dispatchEvent(new Event("input",{bubbles:true}));
    };
    let uppercase=false;
    const characterKeys:Array<{button:HTMLButtonElement;value:string}>=[];
    const keys=input instanceof HTMLInputElement&&input.type==="number"?"0123456789.-":"1234567890qwertyuiopasdfghjklzxcvbnm-._:/?&=+@%#~";
    for(const key of keys){
        const button=document.createElement("button");
        button.type="button";button.className="btn secondary";button.textContent=key;
        const entry={button,value:key};
        characterKeys.push(entry);
        button.onclick=()=>insert(uppercase&&/^[a-z]$/.test(key)?key.toUpperCase():key);
        grid.append(button);
    }
    dialog.append(grid);
    const actions=document.createElement("div");
    actions.className="tv-text-keyboard-actions";
    for(const [label,action] of [
        ["Mayús",()=>{
            uppercase=!uppercase;
            for(const entry of characterKeys)entry.button.textContent=uppercase&&/^[a-z]$/.test(entry.value)?entry.value.toUpperCase():entry.value;
        }],
        ["Espacio",()=>insert(" ")],
        ["Borrar",()=>{
            if(input instanceof HTMLInputElement&&input.type==="number"){
                setValue(input.value.slice(0,-1));
                return;
            }
            const start=input.selectionStart??input.value.length;
            const end=input.selectionEnd??start;
            if(start===end&&start>0)input.setRangeText("",start-1,start,"end");
            else input.setRangeText("",start,end,"end");
            input.dispatchEvent(new Event("input",{bubbles:true}));
        }],
        ["Listo",()=>{suppressedFocus.add(input);dialog.close();}],
    ] as const){
        const button=document.createElement("button");
        button.type="button";button.className=label==="Listo"?"btn primary":"btn secondary";
        button.textContent=label;button.onclick=action;actions.append(button);
    }
    dialog.append(actions);
    dialog.addEventListener("cancel",event=>{event.preventDefault();suppressedFocus.add(input);dialog.close();});
    dialog.addEventListener("close",()=>{
        dialog.remove();
        input.inputMode=previousInputMode;
        if(input.isConnected)focus(input);
    },{once:true});
    document.body.append(dialog);
    dialog.showModal();
    focus(dialog.querySelector<HTMLElement>("button")!);
}

export function setupTvNavigation() {
    document.documentElement.classList.add("luma-tv");
    document.addEventListener("focusin",event=>{
        const target=event.target;
        if(!textEntry(target))return;
        if(suppressedFocus.has(target)){suppressedFocus.delete(target);return;}
        openKeyboard(target);
    },true);
    let scheduled=0;
    function restore(){
        scheduled=0;
        const area=scope();
        const active=document.activeElement;
        if(active instanceof HTMLElement&&active.matches(controls)&&area.contains(active)&&usable(active))return;
        const preferred=Array.from(area.querySelectorAll<HTMLElement>(initial)).find(usable);
        const target=preferred??Array.from(area.querySelectorAll<HTMLElement>(controls)).find(usable);
        if(target)focus(target);
    }
    function schedule(){
        if(!scheduled)scheduled=requestAnimationFrame(restore);
    }
    new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,attributes:true,
        attributeFilter:["open","inert","hidden","aria-hidden"]});
    schedule();
    requestAnimationFrame(()=>{
        const active=document.activeElement;
        if(textEntry(active))openKeyboard(active);
    });
    window.addEventListener("focus",schedule);

    Object.assign(window,{lumaTvKey(direction:Direction) {
        restore();
        const area=scope();
        const active=document.activeElement;
        if(!(active instanceof HTMLElement))return;
        if(direction==="select"){
            if(active instanceof HTMLSelectElement){chooseOption(active);return;}
            if(active instanceof HTMLTextAreaElement ||
                active instanceof HTMLInputElement && ["text","password","search","number","email","url","tel"].includes(active.type)){
                if(active instanceof HTMLInputElement||active instanceof HTMLTextAreaElement)openKeyboard(active);
                return "edit";
            }
            if(active.matches(controls))active.click();
            schedule();
            return;
        }
        if(!area.contains(active)||!usable(active))return;
        const current={node:active,rect:active.getBoundingClientRect()};
        const shelf=active.closest<HTMLElement>(shelfSelector);
        const horizontal=direction==="left"||direction==="right";
        const row=active.closest<HTMLElement>(".prisma-poster-rail,.home-continue ul");
        if(horizontal&&row){
            const target=next(candidates(row),current,direction);
            if(target){focus(target);return;}
        }
        // Keep distant shelves deferred. The next key can advance again from the adjacent shelf.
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
            const section=node.closest(shelfSelector);
            return !section||nearby.has(section);
        }),current,direction);
        if(target)focus(target);
    }});
}
