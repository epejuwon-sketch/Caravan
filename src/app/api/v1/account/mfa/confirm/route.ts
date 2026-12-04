import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { confirmEnrolment } from "@/modules/security/mfa";

import { createMfaActionRoute } from "../handlers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = (request: Request): Promise<Response> =>
  createMfaActionRoute({ actor: getActor, db: getDatabase }, confirmEnrolment).POST(
    request,
  );
