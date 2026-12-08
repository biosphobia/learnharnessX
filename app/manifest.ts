import type { MetadataRoute } from "next";

/** The web manifest (/manifest.webmanifest): lets a hosted deployment be
 * added to the Home Screen and opened without browser chrome
 * (docs/hosting.md). Icons come from scripts/make-web-icons.mjs. There is no
 * service worker: the app needs its server and does not work offline. */
export default function manifest(): MetadataRoute.Manifest {
	return {
		name: "LearnHarness",
		short_name: "LearnHarness",
		description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
		start_url: "/",
		scope: "/",
		display: "standalone",
		background_color: "#141414",
		theme_color: "#141414",
		icons: [
			{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
			{ src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
		],
	};
}
