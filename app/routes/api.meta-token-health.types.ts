export interface MetaTokenHealthSuccess {
  ok: true;
  status: "valid";
  expiresAt: number | null;
  expiresInSeconds: number | null;
  scopesCount: number;
  smokeTested: boolean;
}

export interface MetaTokenHealthFailure {
  ok: false;
  error: string;
}

export interface MetaTokenHealthManualRotationRequired {
  ok: false;
  status: "manual_rotation_required";
  error: string;
}

export type MetaTokenHealthResponse =
  | MetaTokenHealthSuccess
  | MetaTokenHealthManualRotationRequired
  | MetaTokenHealthFailure;
