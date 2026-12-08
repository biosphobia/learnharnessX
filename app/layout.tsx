import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Source_Sans_3 } from "next/font/google";
import { connection } from "next/server";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import UpdateBanner from "@/components/update-banner";
import { PluginsProvider } from "@/components/plugins";
import { hostedMode, readThemeBoot } from "@/src/server";

// Chrome = JetBrains Mono, teaching prose = Source Sans 3, titles = CMU
// Serif (the bundled lh-cmu @font-face in globals.css — no CDN).
const ui = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });
const prose = Source_Sans_3({ subsets: ["latin"], variable: "--font-sans3" });

const BASE_METADATA: Metadata = {
	title: "Learning Harness",
	description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
};

// Hosted mode (docs/hosting.md) is the one place the app runs in an ordinary
// mobile browser, so only it gets the Home Screen tags and the edge-to-edge
// viewport; the desktop and Android shells keep the head they had.
// connection(): the mode is this server's configuration, not the build's.
export async function generateMetadata(): Promise<Metadata> {
	await connection();
	if (!hostedMode()) return BASE_METADATA;
	return {
		...BASE_METADATA,
		appleWebApp: { capable: true, title: "LearnHarness", statusBarStyle: "default" },
		// Next writes the standard mobile-web-app-capable; older iOS reads this one.
		other: { "apple-mobile-web-app-capable": "yes" },
		icons: {
			icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
			apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
		},
	};
}

/** Pinch-zoom stays available: no maximum-scale or user-scalable here. */
export async function generateViewport(): Promise<Viewport> {
	await connection();
	if (!hostedMode()) return {};
	return { viewportFit: "cover", themeColor: readThemeBoot().vars["--background"] };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
	// The theme is server-rendered — its class AND its color variables —
	// so no first frame ever shows the wrong theme. connection(): the
	// record and the theme files are per-machine disk state — without it a
	// prerendered route (settings) would bake the BUILD machine's record.
	await connection();
	const { appearance, theme, vars } = readThemeBoot();
	return (
		<html
			lang="en"
			className={`${theme.mode} ${ui.variable} ${prose.variable}`}
			style={vars as React.CSSProperties}
			// Read by isHostedMode() (components/host-platform.ts) and the
			// safe-area rules in globals.css.
			data-lh-hosted={hostedMode() ? "" : undefined}
			suppressHydrationWarning
		>
			<body className="min-h-dvh antialiased">
			{/* The notification channel rides OUTSIDE everything: sidebar, dock,
				 and pages all subscribe as the polls retire (push S3, 2026-10-02). */}
			<ServerEventsProvider>
				<PluginsProvider>
					<AppearanceProvider initialAppearance={appearance} initialTheme={theme}>
						<SidebarProvider>
							<ActivityProvider>
								<AppShell>{children}</AppShell>
							</ActivityProvider>
						</SidebarProvider>
					</AppearanceProvider>
				</PluginsProvider>
			</ServerEventsProvider>
			{/* Auto-update banner (Wave C): fixed card, Electron-only pushes. */}
			<UpdateBanner />
		</body>
		</html>
	);
}
