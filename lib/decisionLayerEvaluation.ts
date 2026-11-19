// Shared Decision Layer evaluation types.
//
// The evaluate routes return this payload, the live Decision Layer page renders
// it, and `decision_layer_evaluations.evaluation` stores it verbatim — so the
// history and comparison views render saved work through the same shape the
// page uses for a fresh run.

export interface ReadinessAxis {
  axis: string;
  score: number;
  label: string;
  note: string;
}
export interface CoachingPhase {
  phase?: number;
  title: string;
  timeframe?: string;
  timeEstimate?: string;
  actions: string[];
}
export type FrameNoteSeverity = "critical" | "moderate" | "minor";

/**
 * One issue pinned to a position in the asset. `marker` is a timestamp for
 * video and audio ("0:12"), a region for images ("upper-left quadrant"), or a
 * passage for text ("Paragraph 3"); `seconds` is filled in only when the marker
 * is a real clock position, so nothing renders a fake timeline for still media.
 */
export interface FrameNote {
  marker: string;
  seconds: number | null;
  issueType: string;
  severity: FrameNoteSeverity;
  observation: string;
  fix: string;
}
export interface PricingTier {
  tier: string;
  range: string;
  justification: string;
  upgradeAction?: string;
}
// Phase 2 Evaluation — unified for image and video
export interface Evaluation {
  decision: "yes" | "not-yet" | "no";
  title: string;
  honestAssessment: string;
  evidenceUsed?: string | string[];
  worthIt: {
    verdict: "yes" | "maybe" | "no";
    explanation: string;
  };
  // NEW: 6-axis readiness
  readinessScores: ReadinessAxis[];
  overallReadiness: number;
  alignmentVerdict: string;
  // NEW: Coaching roadmap
  coachingRoadmap: CoachingPhase[];
  // NEW: Tiered pricing
  pricingGuidance: {
    tiers: PricingTier[];
    currentTier: string;
    currentRange: string;
    potentialRange: string;
    rationale: string;
    // Legacy fields
    range?: string;
    pricingTips?: string;
    licenseOptions?: { type: string; price: string }[];
  };
  // NEW: Pain point
  topPainPoint: string;
  // Existing fields
  whereToStart: { priority: string; steps: string[] };
  contentCritique: {
    strengths: string[];
    weaknesses: string[];
    improvements: string[];
  };
  nextSteps: string[];
  realTalk: string;
  KAIZORAStrategy?: {
    strategyType: string;
    features: string[];
    rationale: string;
  };
  marketReality?: { demand: string; competition: string; analysis: string };
  // ─── NEW Phase 3 fields ────────────────────────────
  whatISaw?: {
    subjects: string;
    lighting: string;
    color: string;
    composition: string;
    mood: string;
  };
  whatYouToldMe?: {
    goal: string;
    pain: string;
    constraints: string;
    buyerType: string;
  };
  realAlignment?: {
    score: number;
    gapSummary: string;
    blindSpots: string[];
  };
  // Frame/region-anchored issues — what coaching mode quotes positions from.
  frameNotes?: FrameNote[];
  /** Video with sound: do the lips follow the words (the Remix Studio's check)? decisionLayerLipSyncRules.ts */
  lipSync?: { score: number; weak: boolean; reason: string };
  myRecommendation?: {
    verdict: "Ready" | "Refine" | "Explore" | "Flag";
    reasoning: string;
  };
  exactEdits?: Array<{
    edit: string;
    why: string;
    effort: "Quick" | "Medium" | "Deep";
  }>;
  honestPricing?: {
    low: number;
    high: number;
    currency: string;
    reasoning: string;
    comparable: string;
  };
  fastestPath?: Array<{
    step: string;
    timeEstimate: string;
  }>;
  evidenceDetails?: {
    fileCount: number;
    resolution: string;
    framesAnalyzed: number;
    modelUsed: string;
    analysisTimestamp: string;
    signalsSummary: string;
    statusLog?: string[];
  };
  analysisStatusLog?: string[];
  // Text Intelligence (Phase 3 — text-specific)
  whatIRead?: {
    contentType: string;
    tone: string;
    structure: string;
    keyTopics: string;
    mood: string;
  };
  // Audio Intelligence (Phase 3 — audio-specific)
  whatIHeard?: {
    instruments: string;
    rhythm: string;
    tonality: string;
    production: string;
    mood: string;
  };
  audioIntelligence?: {
    genres: { genre: string; confidence: number }[];
    moods: { mood: string; confidence: number }[];
    instruments: string[];
    isVocal: boolean;
    vocalGender: string;
    danceability: number;
    engagement: number;
    approachability: number;
    bpm: number;
    key: string;
    structure: { section: string; startTime: number; endTime: number }[];
    hasSpeech: boolean;
    transcript: string;
  };
  // Video-specific legacy
  scores?: {
    overall: number;
    technical: number;
    commercial: number;
    narrative: number;
    confidence: number;
  };
  videoMetadata?: {
    duration: string;
    resolution: string;
    fileSize: string;
    format: string;
    framesAnalyzed: number;
  };
  technicalBreakdown?: {
    composition: string;
    technicalAssessment: string;
    visualDescription: string;
  };
  marketAnalysis?: {
    commercialPotential: string;
    targetAudience: string;
    bestPlatforms: string[];
    demandLevel: string;
  };
  closingQuestion?: string;
  // Legacy-shaped block every media pipeline still emits. Its `confidence` is
  // the only confidence number image, audio, and text evaluations carry.
  fallbackEvaluation?: {
    vision_evidence?: string;
    decision?: string;
    confidence?: number;
    reasons?: string[];
    recommended_fixes?: string[];
    [key: string]: unknown;
  };
}
