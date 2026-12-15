import { notFound } from "next/navigation";
import AndroidStudy from "@/components/android-study";
export default function StudyPage() {
	if (process.env.LH_ANDROID_HOST !== "1") notFound();
	return <AndroidStudy />;
}
