// MD·music: real, time-synchronised spectra without routing audio through Web Audio.
// OfflineAudioContext only decodes a copy on demand. The original audio element
// remains the playback source, including on the lock screen and in the background.
(() => {
    "use strict";
    const audio = document.getElementById("audio");
    const player = document.getElementById("player");
    const selector = document.getElementById("visualSwitch");
    const stage = document.getElementById("visualStage");
    const canvas = document.getElementById("visualCanvas");
    const artwork = document.getElementById("visualCover");
    const originalCover = document.getElementById("cover");
    const status = document.getElementById("visualStatus");
    const ctx = canvas.getContext("2d");
    const modes = ["vinyl", "spectrum", "radial"];
    const buttons = [...selector.querySelectorAll("[data-visual-mode]")];
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const N = 1024, BANDS = 36, SAMPLE_RATE = 16000;
    const real = new Float32Array(N), imag = new Float32Array(N);
    const hann = new Float32Array(N), reverse = new Uint16Array(N);
    const cos = new Float32Array(N / 2), sin = new Float32Array(N / 2);
    const levels = new Float32Array(BANDS);
    const raw = new Float32Array(BANDS);
    const edges = new Uint16Array(BANDS + 1);
    for(let i=0;i<N;i++){
        hann[i] = .5 - .5*Math.cos(2*Math.PI*i/(N-1));
        let n=i, r=0;
        for(let bit=1;bit<N;bit*=2){r=(r<<1)|(n&1);n>>=1}
        reverse[i]=r;
        if(i<N/2){cos[i]=Math.cos(-2*Math.PI*i/N);sin[i]=Math.sin(-2*Math.PI*i/N)}
    }
    let mode = "vinyl", source = "", buffer = null, loading = null;
    let generation = 0, failure = false, frame = 0, lastFrame = 0;
    function buildEdges(rate){
        const min=55, max=Math.min(rate*.47,7500);
        for(let i=0;i<=BANDS;i++){
            edges[i]=Math.max(1,Math.min(N/2,Math.floor(min*Math.pow(max/min,i/BANDS)*N/rate)));
        }
    }
    function measure(time){
        raw.fill(0);
        if(!buffer) return;
        const left=buffer.getChannelData(0);
        const right=buffer.numberOfChannels>1 ? buffer.getChannelData(1) : left;
        const start=Math.floor(time*buffer.sampleRate)-N/2;
        for(let i=0;i<N;i++){
            const pos=start+i;
            real[reverse[i]]=pos>=0&&pos<left.length ? (left[pos]+right[pos])*.5*hann[i] : 0;
            imag[reverse[i]]=0;
        }
        for(let width=2;width<=N;width*=2){
            const half=width/2, stride=N/width;
            for(let base=0;base<N;base+=width){
                for(let j=0;j<half;j++){
                    const a=base+j,b=a+half,k=j*stride;
                    const tr=real[b]*cos[k]-imag[b]*sin[k];
                    const ti=real[b]*sin[k]+imag[b]*cos[k];
                    real[b]=real[a]-tr;imag[b]=imag[a]-ti;
                    real[a]+=tr;imag[a]+=ti;
                }
            }
        }
        for(let band=0;band<BANDS;band++){
            const lo=edges[band], hi=Math.min(N/2,Math.max(lo+1,edges[band+1]));
            let power=0;
            for(let bin=lo;bin<hi;bin++) power=Math.max(power,real[bin]**2+imag[bin]**2);
            const amplitude=4*Math.sqrt(power)/N;
            // Convert the measured spectral magnitude into a useful visual range.
            const db=20*Math.log10(Math.max(amplitude,1e-7));
            raw[band]=Math.max(0,Math.min(1,(db+60)/53));
        }
    }
    function draw(){
        if(!ctx) return;
        const light=document.documentElement.dataset.theme==="mist";
        const colors=light?["#6742a2","#9563c4","#bd519b"]:["#8e83ff","#c292ff","#f19bd2"];
        ctx.clearRect(0,0,400,400);
        const gradient=ctx.createLinearGradient(22,100,378,300);
        gradient.addColorStop(0,colors[0]);gradient.addColorStop(.55,colors[1]);gradient.addColorStop(1,colors[2]);
        ctx.strokeStyle=gradient;ctx.lineCap="round";
        if(mode==="radial"){
            ctx.lineWidth=3.6;
            for(let i=0;i<BANDS*2;i++){
                const angle=2*Math.PI*i/(BANDS*2)-Math.PI/2;
                const level=levels[i<BANDS?i:(BANDS*2-1-i)];
                const inner=104,outer=inner+3+level*78;
                ctx.beginPath();ctx.moveTo(200+Math.cos(angle)*inner,200+Math.sin(angle)*inner);
                ctx.lineTo(200+Math.cos(angle)*outer,200+Math.sin(angle)*outer);ctx.stroke();
            }
        }else{
            ctx.lineWidth=5.4;
            for(let i=0;i<BANDS;i++){
                const x=26+i*(348/(BANDS-1)), size=2+levels[i]*66;
                ctx.beginPath();ctx.moveTo(x,288-size);ctx.lineTo(x,288+size);ctx.stroke();
            }
        }
    }
    function active(){
        return mode!=="vinyl"&&!player.classList.contains("hidden")&&!document.hidden;
    }
    function stopFrame(){if(frame){cancelAnimationFrame(frame);frame=0}}
    function render(now){
        frame=0;
        if(!active())return;
        if(now-lastFrame >= (reduced.matches?150:32)){
            lastFrame=now;
            measure(audio.currentTime||0);
            for(let i=0;i<BANDS;i++){
                const value=raw[i];levels[i]+= (value-levels[i])*(value > levels[i] ? .68 : .32);
            }
            draw();
        }
        if(buffer&&!audio.paused&&!audio.ended)frame=requestAnimationFrame(render);
    }
    function refreshFrame(){
        if(!active())return;
        if(audio.paused||audio.ended){
            stopFrame();measure(audio.currentTime||0);levels.set(raw);draw();
        }else if(!frame){lastFrame=0;frame=requestAnimationFrame(render)}
    }
    function cancelLoad(){
        generation++;
        if(loading){loading.abort();loading=null}
    }
    async function decode(url){
        const Decoder=window.OfflineAudioContext||window.webkitOfflineAudioContext;
        if(!Decoder||!ctx){failure=true;status.textContent="Визуализация не поддерживается";return}
        const controller=new AbortController(), request=++generation;
        loading=controller;status.textContent="Подготовка спектра…";
        try{
            const response=await fetch(url,{signal:controller.signal,credentials:"same-origin"});
            if(!response.ok)throw new Error("audio");
            const encoded=await response.arrayBuffer();
            if(request!==generation||!active())return;
            const decoder=new Decoder(1,1,SAMPLE_RATE);
            // Promise and callback forms are supported by different Safari versions.
            const decoded=await new Promise((resolve,reject)=>{
                const result=decoder.decodeAudioData(encoded,resolve,reject);
                if(result&&typeof result.then==="function")result.then(resolve,reject);
            });
            if(request!==generation||!active()||source!==url)return;
            buffer=decoded;buildEdges(buffer.sampleRate);levels.fill(0);
            status.textContent="";refreshFrame();
        }catch(error){
            if(request===generation&&!controller.signal.aborted){
                failure=true;status.textContent="Спектр недоступен";levels.fill(0);draw();
            }
        }finally{
            if(request===generation)loading=null;
        }
    }
    function sync(){
        const url=audio.getAttribute("src") ? audio.src : "";
        if(url!==source){
            cancelLoad();source=url;buffer=null;failure=false;levels.fill(0);status.textContent="";
        }
        const albumArt=originalCover.getAttribute("src");
        if(albumArt&&artwork.getAttribute("src")!==albumArt)artwork.setAttribute("src",albumArt);
        if(!active()){
            stopFrame();
            if(loading){cancelLoad();status.textContent=""}
            if(mode==="vinyl"){buffer=null;levels.fill(0);failure=false;status.textContent=""}
            return;
        }
        if(!url){draw();return}
        if(!buffer&&!loading&&!failure){decode(url)}
        if(buffer){status.textContent="";refreshFrame()}
        else{levels.fill(0);draw()}
    }
    function setMode(value,save=false){
        mode=modes.includes(value)?value:"vinyl";
        player.dataset.visualMode=mode;
        selector.dataset.position=String(modes.indexOf(mode));
        buttons.forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.visualMode===mode)));
        stage.hidden=mode==="vinyl";
        if(save){try{localStorage.setItem("madenmusic_visual_mode",mode)}catch{}}
        failure=false;sync();
    }
    buttons.forEach(button=>button.addEventListener("click",()=>setMode(button.dataset.visualMode,true)));
    selector.addEventListener("keydown",event=>{
        if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;
        event.preventDefault();
        const index=event.key==="Home"?0:event.key==="End"?2:Math.max(0,Math.min(2,modes.indexOf(mode)+(event.key==="ArrowLeft"?-1:1)));
        setMode(modes[index],true);buttons[index].focus();
    });
    const observer=new MutationObserver(sync);
    observer.observe(player,{attributes:true,attributeFilter:["class"]});
    observer.observe(audio,{attributes:true,attributeFilter:["src"]});
    observer.observe(originalCover,{attributes:true,attributeFilter:["src"]});
    observer.observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
    ["play","pause","playing","seeked","loadedmetadata","ended"].forEach(type=>audio.addEventListener(type,sync));
    document.addEventListener("visibilitychange",sync);
    let saved="vinyl";try{saved=localStorage.getItem("madenmusic_visual_mode")||"vinyl"}catch{}
    setMode(saved);
})();
