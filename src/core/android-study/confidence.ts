// Store the same strings as the iPad notebook. Do not rewrite past ratings.
export const ratings = ["1", "2", "3", "4", "5"] as const;
export const confidenceValues = ["Unrated", ...ratings, "Low", "Medium", "High", "Guessing", "Unsure", "Confident"] as const;

export function numericConfidence(value:string) {
	switch (value) {
		case "Low": case "Guessing": return "1";
		case "Medium": case "Unsure": return "3";
		case "High": case "Confident": return "5";
		default: return /^[1-5]$/.test(value) ? value : undefined;
	}
}

export function confidenceLabel(value:string) {
	if (value === "Unrated") return "Confidence unrated";
	return "Confidence " + value + (/^[1-5]$/.test(value) ? "/5" : "");
}
