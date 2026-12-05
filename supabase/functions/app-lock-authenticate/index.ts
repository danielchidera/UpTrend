import { createClient } from "npm:@supabase/supabase-js@2";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "npm:@simplewebauthn/server@14.1.0";

const ORIGIN = "https://up-trend-eosin.vercel.app";
const RP_ID = "up-trend-eosin.vercel.app";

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

function hexToBytes(value: string): Uint8Array<ArrayBuffer> {
  const hex = value.startsWith("\\x") ? value.slice(2) : value;

  if (!/^(?:[0-9a-fA-F]{2})+$/.test(hex)) {
    throw new Error("Invalid stored credential public key.");
  }

  const bytes = new Uint8Array(hex.length / 2);

  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }

  return bytes;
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
      global: {
        headers: { Authorization: authorization },
      },
    });

    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      return respond({ error: "Your session is invalid." }, 401);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const contentLength = Number(
      req.headers.get("content-length") ?? "0",
    );

    if (contentLength > 65536) {
      return respond({ error: "Request is too large." }, 413);
    }

    let body: Record<string, unknown>;

    try {
      const rawBody = await req.text();

      if (rawBody.length > 65536) {
        return respond({ error: "Request is too large." }, 413);
      }

      const parsed = JSON.parse(rawBody);

      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed)
      ) {
        return respond({ error: "Invalid request body." }, 400);
      }

      body = parsed;
    } catch {
      return respond({ error: "Invalid JSON request." }, 400);
    }

    const action = body.action;

    if (action !== "begin" && action !== "complete") {
      return respond({ error: "Unknown action." }, 400);
    }

    if (action === "begin") {
      const { data: credentials, error: credentialsError } = await admin
        .from("app_lock_credentials")
        .select("credential_id, transports")
        .eq("user_id", user.id);

      if (credentialsError) throw credentialsError;

      if (!credentials?.length) {
        return respond({
          error: "No biometric device is registered for this account.",
          code: "NO_CREDENTIALS",
        }, 404);
      }

      const options = await generateAuthenticationOptions({
        rpID: RP_ID,
        userVerification: "required",
        allowCredentials: credentials.map((item) => ({
          id: item.credential_id,
          transports: item.transports ?? [],
        })),
      });

      const { data: challenge, error: challengeError } = await admin
        .from("app_lock_challenges")
        .insert({
          user_id: user.id,
          challenge: options.challenge,
          purpose: "authentication",
          expires_at: new Date(
            Date.now() + 5 * 60 * 1000,
          ).toISOString(),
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
        return respond({
          error: "A valid authentication response is required.",
        }, 400);
      }

      const response = body.response as Record<string, unknown>;

      if (
        typeof response.id !== "string" ||
        !response.id ||
        response.id.length > 2048
      ) {
        return respond({ error: "Invalid credential identifier." }, 400);
      }

      const { data: credential, error: credentialError } = await admin
        .from("app_lock_credentials")
        .select(
          "id, credential_id, public_key, counter, transports",
        )
        .eq("user_id", user.id)
        .eq("credential_id", response.id)
        .maybeSingle();

      if (credentialError) throw credentialError;

      if (!credential) {
        return respond({ error: "This device is not registered." }, 404);
      }

      if (
        typeof body.challengeId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          body.challengeId,
        )
      ) {
        return respond({ error: "Invalid authentication challenge ID." }, 400);
      }

      const { data: pending, error: pendingError } = await admin
        .from("app_lock_challenges")
        .select("id")
        .eq("id", body.challengeId)
        .eq("user_id", user.id)
        .eq("purpose", "authentication")
        .is("consumed_at", null)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();

      if (pendingError) throw pendingError;

      if (!pending) {
        return respond({
          error: "Authentication challenge expired. Try again.",
        }, 400);
      }

      const { data: consumed, error: consumeError } = await admin.rpc(
        "consume_app_lock_challenge",
        {
          p_challenge_id: body.challengeId,
          p_user_id: user.id,
          p_purpose: "authentication",
        },
      );

      if (consumeError) throw consumeError;

      if (!consumed) {
        return respond({
          error: "Challenge expired or already used.",
        }, 400);
      }

      const verification = await verifyAuthenticationResponse({
        response: response as never,
        expectedChallenge: consumed,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        credential: {
          id: credential.credential_id,
          publicKey: hexToBytes(credential.public_key),
          counter: Number(credential.counter),
          transports: credential.transports ?? [],
        },
        requireUserVerification: true,
      });

      if (!verification.verified) {
        return respond({ error: "Device verification failed." }, 401);
      }

      const { error: updateError } = await admin
        .from("app_lock_credentials")
        .update({
          counter: verification.authenticationInfo.newCounter,
          last_used_at: new Date().toISOString(),
        })
        .eq("id", credential.id)
        .eq("user_id", user.id);

      if (updateError) throw updateError;

      return respond({
        success: true,
        message: "Device verified successfully.",
      });
    }

    return respond({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("App Lock authentication error:", error);
    return respond({
      error: "Device authentication could not be completed.",
    }, 500);
  }
});
