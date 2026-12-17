"use client";

import dynamic from "next/dynamic";

// The phone desk needs the WebView bridge, local storage and the settings
// provider. Mount after the host shell has initialized its contexts.
export default dynamic(() => import("./android-study"), {
	ssr: false,
	loading: () => <div style={{ background: "#0e1a1f", color: "#69efd1", padding: 24 }}>Opening Coach…</div>,
});
