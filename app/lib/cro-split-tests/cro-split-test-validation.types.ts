export type CroSplitTestStatus = "draft" | "active" | "completed" | "archived";
export type CroSplitTestMemberRole = "control" | "variant";

export interface CroSplitTestMemberValidationInput {
  role: string;
  destinationUrl: string;
  amazonAttributionCampaignName: string;
  amazonAttributionAdGroupName: string;
  canonicalAdGroupKey?: string | null;
  intelligemsVariationId?: string | null;
  intelligemsRedirectId?: string | null;
  splitPercentage?: string | number | null;
  notes?: string | null;
}

export interface CroSplitTestValidationInput {
  name: string;
  productSlug: string;
  channelSlug: string;
  controlUrl: string;
  startsOn: string;
  endsOn?: string | null;
  splitNotes?: string | null;
  notes?: string | null;
  intelligemsExperienceId?: string | null;
  status?: string | null;
  members?: readonly CroSplitTestMemberValidationInput[];
}

export interface CroSplitTestValidationOptions {
  today?: string;
}

export interface CroSplitTestMemberDraft {
  role: CroSplitTestMemberRole;
  destinationUrl: string;
  amazonAttributionCampaignName: string;
  amazonAttributionAdGroupName: string;
  amazonAttributionKey: string;
  canonicalAdGroupKey: string | null;
  intelligemsVariationId?: string | null;
  intelligemsRedirectId?: string | null;
  splitPercentage: string | null;
  notes: string | null;
}

export interface CroSplitTestDraft {
  name: string;
  productSlug: string;
  channelSlug: string;
  controlUrl: string;
  startsOn: string;
  endsOn: string | null;
  splitNotes: string | null;
  notes: string | null;
  intelligemsExperienceId?: string | null;
  status: CroSplitTestStatus;
  members: CroSplitTestMemberDraft[];
}

export type CroSplitTestValidationResult =
  | {
      status: "valid";
      draft: CroSplitTestDraft;
    }
  | {
      status: "invalid";
      errors: string[];
    };
