import { createClient } from "npm:@supabase/supabase-js@2";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from "npm:@simplewebauthn/server@14.1.0";

const ORIGIN = "https://up-trend-eosin.vercel.app";
const RP_ID = "up-trend-eosin.vercel.app";
const RP_NAME = "UpTrend";

const corsHeaders = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function respond(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function bytesToHex(bytes: Uint8Array): string {
  return "\\x" + Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req: Request) => {
  if (req.headers.get("origin") !== ORIGIN) {
    return respond({ error: "Origin not allowed." }, 403);
  }

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return respond({ error: "Method not allowed." }, 405);
  }

  try {
    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return respond({ error: "Authentication required." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ??
      (() => {
        const keys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
        if (!keys) return undefined;
        try {
          return JSON.parse(keys).default;
        } catch {
          return undefined;
        }
      })();

    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
      (() => {
        const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
        if (!keys) return undefined;
        try {
          return JSON.parse(keys).default;
        } catch {
          return undefined;
        }
      })();

    if (!supabaseUrl || !anonKey || !serviceKey) {
      console.error("Required Supabase environment variables are missing.");
      return respond({ error: "Server configuration error." }, 500);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      global: { headers: { Authorization: authorization } },
    });

    const { data: { user }, error: authError } = await authClient.auth
      .getUser();

    if (authError || !user) {
      return respond({ error: "Your session is invalid." }, 401);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const contentLength = Number(req.headers.get("content-length") ?? "0");

    if (contentLength > 65536) {
      return respond({ error: "Request is too large." }, 413);
    }

    let body: Record<string, any>;

    try {
      const rawBody = await req.text();

      if (rawBody.length > 65536) {
        return respond({ error: "Request is too large." }, 413);
      }

      const parsed = JSON.parse(rawBody);

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return respond({ error: "Invalid request body." }, 400);
      }

      body = parsed;
    } catch {
      return respond({ error: "Invalid JSON request." }, 400);
    }

    const action = body.action;

    if (action !== "begin" && action !== "complete" && action !== "list") {
      return respond({ error: "Unknown action." }, 400);
    }

    if (action === "list") {
      const { data: devices, error: listError } = await admin
        .from("app_lock_credentials")
        .select("id, device_name, created_at, last_used_at, device_type, backed_up")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (listError) throw listError;

      return respond({ success: true, devices: devices ?? [] });
    }

    if (action === "begin") {
      const { data: existing, error: listError } = await admin
        .from("app_lock_credentials")
        .select("credential_id, transports")
        .eq("user_id", user.id);

      if (listError) throw listError;

      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: RP_ID,
        userID: new TextEncoder().encode(user.id),
        userName: user.email ?? user.id,
        userDisplayName: user.email ?? "UpTrend User",
        attestationType: "none",
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "required",
        },
        excludeCredentials: (existing ?? []).map((item) => ({
          id: item.credential_id,
          transports: item.transports ?? [],
        })),
      });

      const { data: challenge, error: challengeError } = await admin
        .from("app_lock_challenges")
        .insert({
          user_id: user.id,
          challenge: options.challenge,
          purpose: "registration",
          expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        })
        .select("id")
        .single();

      if (challengeError) throw challengeError;

      return respond({
        options,
        challengeId: challenge.id,
      });
    }

    if (action === "complete") {
      if (
        !body.response ||
        typeof body.response !== "object" ||
        Array.isArray(body.response)
      ) {
        return respond(
          { error: "A valid registration response is required." },
          400,
        );
      }

      if (
        typeof body.challengeId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          body.challengeId,
        )
      ) {
        return respond({ error: "Invalid registration challenge ID." }, 400);
      }

      const { data: pending, error: pendingError } = await admin
        .from("app_lock_challenges")
        .select("id")
        .eq("id", body.challengeId)
        .eq("user_id", user.id)
        .eq("purpose", "registration")
        .is("consumed_at", null)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();

      if (pendingError) throw pendingError;

      if (!pending) {
        return respond({
          error: "Registration challenge expired. Start again.",
        }, 400);
      }

      const { data: consumed, error: consumeError } = await admin.rpc(
        "consume_app_lock_challenge",
        {
          p_challenge_id: body.challengeId,
          p_user_id: user.id,
          p_purpose: "registration",
        },
      );

      if (consumeError) throw consumeError;

      if (!consumed) {
        return respond({ error: "Challenge expired or already used." }, 400);
      }

      const verification = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: consumed,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: true,
      });

      if (!verification.verified || !verification.registrationInfo) {
        return respond({ error: "Device verification failed." }, 400);
      }

      const info = verification.registrationInfo;
      const credential = info.credential;

      const { error: saveError } = await admin
        .from("app_lock_credentials")
        .insert({
          user_id: user.id,
          credential_id: credential.id,
          public_key: bytesToHex(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports ?? [],
          device_type: info.credentialDeviceType,
          backed_up: info.credentialBackedUp,
          device_name: typeof body.deviceName === "string"
            ? body.deviceName.trim().slice(0, 80)
            : null,
        });

      if (saveError) {
        if (saveError.code === "23505") {
          return respond({ error: "This device is already registered." }, 409);
        }
        throw saveError;
      }

      return respond({
        success: true,
        message: "Device registered successfully.",
      });
    }

    return respond({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("App Lock registration error:", error);
    return respond({ error: "Registration could not be completed." }, 500);
  }
});
