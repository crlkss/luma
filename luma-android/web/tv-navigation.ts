type Direction="left"|"right"|"up"|"down"|"select";
type Candidate={node:HTMLElement; rect:DOMRect};

const controls="button:not(:disabled), a[href], input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex^='-'])";
const rows=".prisma-shelf-window,.home-continue ul,.prisma-nav,.profile-choices";
const initial="[data-tv-initial],.profile-unlock input,.profile-editor input,.profile-choices .profile-enter,.prisma-nav-links [aria-current=page],.android-player-back";

function scope():ParentNode {
    return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1)
        ?? document.querySelector(".android-player-opening,.profile-unlock,.profile-editor")
        ?? document;
}

function usable(node:HTMLElement) {
    if (node.closest("[hidden],[inert],[aria-hidden=true],.menu-leaving,.is-outgoing") ||
        node.matches(".prisma-shelf-edge,[aria-disabled=true]")) return false;
    const style=getComputedStyle(node);
    return node.getClientRects().length>0 && style.visibility==="visible";
}

function candidates(area:ParentNode):Candidate[] {
    return Array.from(area.querySelectorAll<HTMLElement>(controls)).flatMap(node=>
        usable(node)?[{node,rect:node.getBoundingClientRect()}]:[]);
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

export function setupTvNavigation() {
    document.documentElement.classList.add("luma-tv");
    let scheduled=0;
    function restore(){
        scheduled=0;
        const area=scope();
        const active=document.activeElement;
        if(active instanceof HTMLElement&&active.matches(controls)&&area.contains(active)&&usable(active))return;
        const list=candidates(area);
        const target=list.find(({node})=>node.matches(initial))??list[0];
        if(target)focus(target.node);
    }
    function schedule(){
        if(!scheduled)scheduled=requestAnimationFrame(restore);
    }
    new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,attributes:true,
        attributeFilter:["open","inert","hidden","aria-hidden"]});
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
                return "edit";
            }
            if(active.matches(controls))active.click();
            schedule();
            return;
        }
        const list=candidates(area);
        const current=list.find(({node})=>node===active);
        if(!current)return;
        const target=next(list,current,direction);
        if(target)focus(target);
    }});
}
