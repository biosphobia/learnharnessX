"use client";

import { useEffect, useRef, useState } from "react";
import type { Course } from "../src/core/android-study/engine";
import type { TaggedPhoto } from "../src/core/android-study/photos";

interface Answer {
	answer:string;
	photos:TaggedPhoto[];
	confidence:string;
}
type Snapshot = (Answer & {key:string;version:string}) | {unavailable:true};
type ActiveCourse = Course & {practiceKey?:string};
const blank = ():Answer => ({answer:"",photos:[],confidence:"Unrated"});
const present = (a:Answer) => !!a.answer || !!a.photos.length || a.confidence!=="Unrated";

function session(key?:string) {
	const value=blank();
	return {key,value,saved:value,version:null as string|null,saving:false};
}

export function usePracticeDraft(course?:ActiveCourse) {
	const active=useRef(session());
	const [draft,show]=useState<Answer>(blank);
	const [status,report]=useState("");
	const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);

	// Serialize writes so a slow eight-page upload cannot overtake a correction
	// or a discard. Send only photos the previous successful write didn't save.
	async function flush() {
		const s=active.current;
		if (!s.key || s.saving || s.saved===s.value) return;
		const value=s.value;
		s.saving=true;
		try {
			const photos=value.photos.map(({data,tag})=>{
				const from=s.saved.photos.findIndex(p=>p.data===data);
				return from<0 ? {data,tag} : {from,tag};
			});
			const body=JSON.stringify({...value,photos,key:s.key,version:s.version});
			const res=await fetch("/api/android-study?draft=1",{
				method:"POST",headers:{"content-type":"application/json"},body,
				keepalive:document.hidden && body.length<20000,
			});
			if (!res.ok) throw Error();
			s.version=(await res.json()).version;
			s.saved=value;
			if (active.current===s && s.value===value) report(present(value)?"Saved on device":"");
		} catch {
			if (active.current===s && s.value===value) report("Draft not saved · keep this screen open");
		} finally {
			s.saving=false;
			if (active.current===s && s.value!==value) void flush();
		}
	}
	function restore(snapshot:Snapshot|undefined, next:ActiveCourse) {
		clearTimeout(timer.current);
		const s=active.current=session(next.practiceKey);
		const unavailable=snapshot && "unavailable" in snapshot;
		if (snapshot && !unavailable && snapshot.key===s.key) {
			s.value=s.saved={answer:snapshot.answer,photos:snapshot.photos,confidence:snapshot.confidence};
			s.version=snapshot.version;
		}
		show(s.value);
		report(unavailable?"Could not read draft":present(s.value)?"Restored draft":"");
	}
	function change(patch:Partial<Answer>,immediate=false) {
		const s=active.current;
		s.value={...s.value,...patch};
		show(s.value);
		report("Saving…");
		clearTimeout(timer.current);
		if (immediate) void flush();
		else timer.current=setTimeout(flush,350);
	}
	function clear(next=course) {
		if (!next) return;
		if (active.current.key!==next.practiceKey) restore(undefined,next);
		else change(blank(),true);
	}
	useEffect(()=>{
		function save() { if(document.hidden) void flush(); }
		window.addEventListener("pagehide",flush);
		document.addEventListener("visibilitychange",save);
		return ()=>{
			window.removeEventListener("pagehide",flush);
			document.removeEventListener("visibilitychange",save);
			clearTimeout(timer.current);
			void flush();
		};
	},[]);
	return {
		...draft,status,restore,clear,
		type:(answer:string)=>change({answer}),
		rate:(confidence:string)=>change({confidence}),
		setPhotos:(photos:TaggedPhoto[])=>{
			const previous=active.current.value.photos;
			const tagOnly=photos.length===previous.length && photos.every((p,i)=>p.data===previous[i]!.data);
			change({photos},!tagOnly);
		},
	};
}
