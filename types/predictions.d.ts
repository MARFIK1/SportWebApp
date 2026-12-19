export type MatchResult = "HOME" | "DRAW" | "AWAY";

export interface PredictionFeatureDrift {
    feature: string;
    value: number;
    z_score: number | null;
}

export interface PredictionInputQuality {
    status: "complete" | "degraded";
    feature_count: number;
    usable_feature_count: number;
    defaulted_feature_count: number;
    coverage_pct: number;
    missing_features: string[];
    invalid_features: string[];
    drift_status: "unavailable" | "stable" | "warning";
    drifted_feature_count: number;
    drifted_features: PredictionFeatureDrift[];
}

export interface ModelPrediction {
    prediction: MatchResult | null;
    prediction_int?: number;
    model?: string;
    calibrated?: boolean;
    probabilities: Record<MatchResult, number>;
    confidence: number | null;
    correct: boolean | null;
}

export interface ConsensusPrediction {
    prediction: MatchResult | null;
    agreement: string | null;
    agreement_pct: number | null;
    votes: Record<MatchResult, number>;
    avg_probabilities: Record<MatchResult, number>;
    correct: boolean | null;
    decision_policy_applied?: boolean;
    input_quality?: PredictionInputQuality | null;
}

export interface MarketModelPrediction {
    prediction: string | number | null;
    confidence: number | null;
    probabilities: Record<string, number>;
}

export interface MarketConsensus {
    card_settlement_profile?: string;
    prediction: string | number | null;
    agreement: string | null;
    agreement_pct: number | null;
    avg_probabilities: Record<string, number>;
    consistency_adjusted?: boolean;
    input_quality?: PredictionInputQuality | null;
}

export interface MarketPrediction {
    models: Record<string, MarketModelPrediction>;
    consensus: MarketConsensus;
}

export interface ModelArtifactContract {
    schema_version: number;
    artifact_id: string;
    release_id?: string;
    variant?: PredictionVariantKey;
    created_at?: string;
    manifest_version?: number;
    dataset_hash?: string;
    code_hash?: string;
    source_commit?: string;
}

export type ModelReleaseStatus = "consistent" | "mixed" | "legacy";

export interface ModelReleaseVariantState {
    status: ModelReleaseStatus;
    artifact: ModelArtifactContract | null;
    artifact_ids: string[];
    matches: number;
    missing_contracts: number;
    invalid_contracts: number;
}

export interface ModelReleaseSnapshot {
    schema_version: number;
    status: ModelReleaseStatus;
    snapshot_id: string | null;
    variants: Partial<Record<PredictionVariantKey, ModelReleaseVariantState>>;
}

export type PredictionVariantKey = "without_odds" | "with_odds";

export type PredictionModelContext = "baseline" | "confirmed_lineup" | "baseline_fallback";

export interface PredictionVariant {
    predictions: Record<string, ModelPrediction>;
    consensus: ConsensusPrediction;
    market_predictions?: {
        btts?: MarketPrediction;
        over_1_5?: MarketPrediction;
        over_2_5?: MarketPrediction;
        corners_over_8_5?: MarketPrediction;
        corners_over_10_5?: MarketPrediction;
        cards_over_3_5?: MarketPrediction;
        cards_over_4_5?: MarketPrediction;
        total_goals?: MarketPrediction;
        total_corners?: MarketPrediction;
        total_cards?: MarketPrediction;
        [key: string]: MarketPrediction | undefined;
    };
    artifact?: ModelArtifactContract;
    odds_used: boolean;
    source_odds?: Record<string, number>;
    model_context_by_target?: Record<string, PredictionModelContext | string>;
    model_artifacts_by_target?: Record<string, ModelArtifactContract>;
    lineup_model_used?: boolean;
    missing_odds_by_target?: Record<string, string[]>;
    missing_runtime_inputs_by_target?: Record<string, string[]>;
    skipped_targets?: string[];
}

export interface OddsAvailability {
    has_base_odds: boolean;
    missing_base_odds: string[];
    source_odds?: Record<string, number>;
}

export interface PredictionMatch {
    start_timestamp?: number | null;
    prematch_forecasts?: Partial<Record<"before_lineups" | "confirmed_lineups", PrematchForecast>>;
    id: string;
    event_id?: number | null;
    league: string;
    comp_type: string;
    season?: string | null;
    home_team: string;
    away_team: string;
    start_time: string;
    status: string;
    actual_result: MatchResult | null;
    actual_score: string | null;
    actual_penalty_score?: string | null;
    actual_extra_time_score?: string | null;
    actual_normal_time_score?: string | null;
    home_score_et?: number | string | null;
    away_score_et?: number | string | null;
    decided_by_penalties?: boolean | null;
    actual_cards: number | null;
    actual_cards_profile?: string | null;
    actual_cards_by_profile?: Record<string, number | null> | null;
    actual_corners: number | null;
    referee_name: string | null;
    predictions: Record<string, ModelPrediction> & { consensus: ConsensusPrediction };
    market_predictions?: {
        btts?: MarketPrediction;
        over_1_5?: MarketPrediction;
        over_2_5?: MarketPrediction;
        corners_over_8_5?: MarketPrediction;
        corners_over_10_5?: MarketPrediction;
        cards_over_3_5?: MarketPrediction;
        cards_over_4_5?: MarketPrediction;
        total_goals?: MarketPrediction;
        total_corners?: MarketPrediction;
        total_cards?: MarketPrediction;
        [key: string]: MarketPrediction | undefined;
    };
    default_prediction_variant?: PredictionVariantKey;
    prediction_variants?: Partial<Record<PredictionVariantKey, PredictionVariant>>;
    odds_availability?: OddsAvailability;
}

interface RecordedMarket {
    prediction: number | string | null;
    probabilities_pct: Record<string, number> | null;
    models?: Record<string, number | string | null>;
}

export interface PrematchForecast {
    generated_at?: string;
    kickoff_at?: string;
    recorded_at: string;
    variant: "without_odds";
    markets: Record<"result" | "btts" | "total_goals", RecordedMarket | null>;
}

export interface ModelAccuracy {
    correct: number;
    incorrect: number;
    total: number;
    accuracy_pct: number;
}

export interface PredictionQualityVariantSummary {
    status: "complete" | "degraded" | "legacy";
    matches_evaluated: number;
    targets_evaluated: number;
    complete_targets: number;
    degraded_targets: number;
    drift_warning_targets: number;
    missing_quality_targets: number;
    feature_count: number;
    usable_feature_count: number;
    defaulted_feature_count: number;
    coverage_pct: number | null;
    target_counts: Record<string, number>;
    missing_feature_counts: Record<string, number>;
    invalid_feature_counts: Record<string, number>;
    drifted_feature_counts: Record<string, number>;
}

export interface PredictionQualitySummary {
    schema_version: number;
    status: "complete" | "degraded" | "legacy";
    variants: Partial<Record<PredictionVariantKey, PredictionQualityVariantSummary>>;
}

export interface PredictionReport {
    schema_version?: number;
    model_release?: ModelReleaseSnapshot;
    prediction_quality?: PredictionQualitySummary;
    date: string;
    status: string;
    generated_at: string;
    updated_at: string;
    summary: {
        total_matches: number;
        finished_matches: number;
        postponed_matches: number;
        inprogress_matches: number;
        unknown_matches: number;
        pending_matches: number;
        model_accuracy: Record<string, ModelAccuracy>;
    };
    matches: PredictionMatch[];
}

export interface AnalysisGoalsSide {
    avg_scored: number;
    avg_conceded: number;
    clean_sheets: number;
    failed_to_score: number;
    score_pct: number;
    avg_xg_for: number;
    avg_xg_against: number;
    n: number;
    xg_n?: number;
}

export interface AnalysisMatch {
    goals: {
        home: AnalysisGoalsSide;
        away: AnalysisGoalsSide;
        expected_goals_home: number;
        expected_goals_away: number;
        expected_total: number;
        btts_pct: number;
        over_1_5_pct: number;
        over_2_5_pct: number;
        over_3_5_pct: number;
    };
    corners: {
        home: { avg_for: number; avg_against: number; n: number };
        away: { avg_for: number; avg_against: number; n: number };
        expected_total: number;
        over_8_5_pct: number;
        over_10_5_pct: number;
    };
    cards: {
        home: { avg_team: number; n: number };
        away: { avg_team: number; n: number };
        expected_total: number;
        over_3_5_pct: number;
        over_4_5_pct: number;
    };
    shots: {
        home: { avg_shots: number; avg_shots_on_target: number; avg_big_chances: number; avg_possession: number; n: number };
        away: { avg_shots: number; avg_shots_on_target: number; avg_big_chances: number; avg_possession: number; n: number };
    };
    form: {
        home: string;
        away: string;
        home_n: number;
        away_n: number;
    };
    data_quality?: {
        goals_source?: "xg" | "scoreline";
        home_history_n?: number;
        away_history_n?: number;
        home_xg_n?: number;
        away_xg_n?: number;
    };
}

export interface AnalysisReport {
    date: string;
    generated_at: string;
    matches: Record<string, AnalysisMatch>;
}
