"use client";
import {useState} from "react";
import {jpeg,photoLimit,type TaggedPhoto} from "../src/core/android-study/photos";

// Resize one page at a time so the camera roll never unpacks eight large bitmaps together.
async function photograph(file:File){
 const image=await createImageBitmap(file);
 try{
  const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
  if(!ctx)throw Error("Cannot resize this picture.");
  for(let side=2000;side>=720;side=Math.floor(side*0.8)){
   const scale=Math.min(1,side/Math.max(image.width,image.height));
   canvas.width=Math.max(1,Math.round(scale*image.width));
   canvas.height=Math.max(1,Math.round(scale*image.height));
   ctx.fillStyle="#fff";
   ctx.fillRect(0,0,canvas.width,canvas.height);
   ctx.drawImage(image,0,0,canvas.width,canvas.height);
   for(const quality of [0.87,0.76]){
    const data=canvas.toDataURL("image/jpeg",quality).split(",")[1];
    if(data && data.length<=1000000)return {data,tag:""};
   }
  }
  throw Error("Could not resize this picture.");
 }finally{image.close()}
}

export function PhotoStrip({photos,change,disabled=false}:{photos?:TaggedPhoto[];change?:(pages:TaggedPhoto[])=>void;disabled?:boolean}){
 const [zoom,select]=useState<number>();
 if(!photos?.length)return null;
 function reorder(i:number,d:number){
  const next=photos!.slice();
  next.splice(i+d,0,...next.splice(i,1));
  change?.(next);
 }
 return <div className="attachments">
  <style href="photo-strip" precedence="default">{`
   .study .photo-row{display:flex;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid #345059}
   .study .photo-row .thumb{width:75px;flex-shrink:0;overflow:hidden;padding:0;background:#0e1a1f}
   .study .photo-row .thumb img{display:block;width:100%;height:90px;object-fit:cover}
   .study .photo-row .photo-title{flex:1;min-width:0}
   .study .photo-actions{display:flex;gap:4px}
   .study .photo-actions button{min-width:41px;background:none;flex:1;padding:6px}
   .study .photo-actions button:last-child{color:#ffd6bf}
   .study .photo-preview{position:fixed;inset:0;overflow:auto;background:#071316f7;z-index:20;padding:12px}
   .study .photo-preview img{width:100%;height:auto}
   .study .photo-preview button{position:sticky;top:0}
  `}</style>
  {photos.map((p,i)=><div className="photo-row" key={i}>
   <button type="button" className="thumb" aria-label={"View page "+(i+1)} onClick={()=>select(i)}><img loading="lazy" src={jpeg(p)} alt={p.tag||"Page "+(i+1)}/></button>
   <div className="photo-title"><small>PAGE {i+1}</small>
    {change?<><input type="text" disabled={disabled} aria-label={"Tag page "+(i+1)} maxLength={60}
     placeholder="Tag · Q1–3, diagram…" value={p.tag}
     onChange={e=>change(photos.map((page,k)=>k===i?{...page,tag:e.target.value}:page))}/>
    <div className="photo-actions">
     <button type="button" aria-label={"Move page "+(i+1)+" up"} disabled={!i||disabled} onClick={()=>reorder(i,-1)}>↑</button>
     <button type="button" aria-label={"Move page "+(i+1)+" down"} disabled={i===photos.length-1||disabled} onClick={()=>reorder(i,1)}>↓</button>
     <button type="button" disabled={disabled} onClick={()=>change(photos.filter((_,k)=>k!==i))}>Remove</button>
    </div></>:<div>{p.tag}</div>}
   </div>
  </div>)}
  {zoom!==undefined&&photos[zoom]&&<div className="photo-preview" role="dialog" aria-label="Working preview">
   <button type="button" onClick={()=>select(undefined)}>Close · Page {zoom+1}</button>
   <img src={jpeg(photos[zoom])} alt={photos[zoom].tag||"Working"}/>
  </div>}
 </div>
}

export function WorkPhotos({photos,change,disabled,loading,processing,legacy=false}:{
 photos:TaggedPhoto[];change:(pages:TaggedPhoto[])=>void;disabled:boolean;loading:boolean;processing:(flag:boolean)=>void;legacy?:boolean
}){
 const [notice,setNotice]=useState("");
 const count=photos.length+(legacy?1:0);
 async function append(files:File[]){
  if(!files.length)return;
  if(files.length+count>photoLimit){setNotice("Choose up to "+(photoLimit-count)+" more pages.");return}
  processing(true);
  setNotice("");
  const next=photos.slice(),failures:string[]=[];
  try{
   for(const file of files){
    try{next.push(await photograph(file))}
    catch{failures.push(file.name)}
   }
   if(next.length!==photos.length)change(next);
   if(failures.length)setNotice("Could not read "+failures.join(", ")+". Try a JPEG or PNG.");
  }finally{processing(false)}
 }
 return <div>
  <label>Working photos · {count} / {photoLimit}
   <input type="file" multiple accept="image/*" disabled={disabled||loading||count>=photoLimit}
    onChange={ev=>{const files=Array.from(ev.target.files??[]);ev.target.value="";void append(files)}}/>
  </label>
  {loading?<small role="status">Preparing pages…</small>:<small>Select several pages. Tags are optional.</small>}
  {notice&&<p role="alert">{notice}</p>}
  <PhotoStrip photos={photos} change={change} disabled={loading||disabled}/>
 </div>
}
