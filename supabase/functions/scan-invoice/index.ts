// Fleet Maintenance System — invoice/receipt scanner
//
// Deno Edge Function. Receives a base64-encoded receipt image/PDF, sends it
// to the Claude API for structured extraction, and returns
// {vendor, vendorDetails, date, invoiceRef, unitNumberGuess, documentType, lineItems: [{category, description, cost}]}
// so the frontend can pre-fill a work order form for the user to review
// (and recategorize/adjust line items) before saving. Never returns
// anything that writes to the database directly — extraction only.
//
// documentType ("estimate" | "final" | "unclear") lets the Receipt Inbox
// tell a vendor's pre-repair quote apart from a completed invoice -- an
// estimate becomes a work order flagged is_estimate (see
// 20261030000000_estimate_tracking.sql) instead of being treated as a
// confirmed final cost. Always human-correctable before saving, same as
// every other extracted field.
//
// lineItems is an array rather than a single category because one shop
// visit commonly covers more than one type of work (e.g. tires + brakes on
// the same invoice) — the frontend needs each service split out with its
// own category so the user can see exactly what will be logged and correct
// any category before saving, rather than one bucket that hides the mix.
//
// vendorDetails (2026-12-24, repair shop database): the shop's name, street, city, state, zip, phone, email, website
// and whether it's a mobile / road service, each null unless PRINTED on the document -- never guessed. `vendor` (name +
// city in one string) stays for compatibility. The receipt pipeline and the backfill feed vendorDetails to
// vendor_match_or_create(); this function itself still never writes anything.
//
// Requires the ANTHROPIC_API_KEY secret (Edge Functions -> Secrets).
// Requires a valid Supabase auth JWT on every request (default verify_jwt
// behavior) — only logged-in CLG users can trigger a scan.
//
// Uses strict tool use (not the SDK's zodOutputFormat helper) --
// @anthropic-ai/sdk/helpers/zod's subpath import fails to resolve in
// Supabase's Deno edge runtime ("worker boot error: Unable to load
// .../helpers/zod.mjs"); the main package import works fine.

import Anthropic from "npm:@anthropic-ai/sdk@0.69.0";

const CATEGORIES = [
  "PM / Oil", "Tires", "Brakes", "Suspension", "Transmission", "Electrical", "Batteries",
  "Engine", "Emissions / Aftertreatment", "AC / HVAC", "Body / Structural",
  "DOT Inspection", "Mid-Trip Inspection", "Tow", "Detailing / Cleaning", "General Repair",
  "Additives / Fluids",
];

const EXTRACT_TOOL = {
  name: "extract_invoice",
  description: "Record the structured maintenance invoice data extracted from the document.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      vendor: { type: "string", description: "Vendor/shop name as printed on the invoice, including location if shown" },
      vendorDetails: {
        type: "object",
        description:
          "The repair shop / vendor that issued the document, from its letterhead or remit-to block. Every field is " +
          "null unless it is actually printed on the document -- never infer or guess an address, phone or website.",
        properties: {
          name: { type: ["string", "null"], description: "Shop / business name only, without the city" },
          street: { type: ["string", "null"], description: "Street address line (number and street, suite if any)" },
          city: { type: ["string", "null"] },
          state: { type: ["string", "null"], description: "Two-letter US state code" },
          zip: { type: ["string", "null"], description: "5-digit ZIP" },
          phone: { type: ["string", "null"], description: "The shop's main phone number" },
          email: { type: ["string", "null"] },
          website: { type: ["string", "null"] },
          isMobileService: {
            type: ["boolean", "null"],
            description: "true if the document shows road service / mobile repair / service call at the truck's location; false if clearly an in-shop repair; null if unclear",
          },
        },
        required: ["name", "street", "city", "state", "zip", "phone", "email", "website", "isMobileService"],
        additionalProperties: false,
      },
      date: { type: ["string", "null"], description: "Service or invoice date in YYYY-MM-DD format, or null if not legible" },
      invoiceRef: { type: ["string", "null"], description: "Invoice number or work order number printed on the document (not a PO number)" },
      unitNumberGuess: { type: ["string", "null"], description: "Truck/trailer unit number if visible on the document, else null" },
      documentType: {
        type: "string",
        enum: ["estimate", "final", "unclear"],
        description:
          "'estimate' if the document is labeled Estimate/Quote, explicitly says it isn't a final bill, or reads " +
          "as a proposed repair awaiting approval. 'final' if it's labeled Invoice/Receipt, shows a paid/amount-due " +
          "balance, or otherwise reads as a completed, billable transaction. 'unclear' only if the document gives " +
          "no real signal either way.",
      },
      lineItems: {
        type: "array",
        description:
          "Every distinct service/repair on the invoice, each with its own category. Most invoices only cover " +
          "one type of work — return a single item then. Split into multiple items only when the invoice clearly " +
          "covers more than one distinct type of work (e.g. a tire replacement AND a separate brake job on the " +
          "same ticket), each with its own share of the total cost.",
        items: {
          type: "object",
          properties: {
            category: { type: "string", enum: CATEGORIES, description: "Best-fit maintenance category for this line item" },
            description: { type: "string", description: "One sentence summary of this specific service" },
            cost: { type: "number", description: "Dollar amount for this line item (all line items should sum to the invoice total)" },
          },
          required: ["category", "description", "cost"],
          additionalProperties: false,
        },
        minItems: 1,
      },
    },
    required: ["vendor", "vendorDetails", "date", "invoiceRef", "unitNumberGuess", "documentType", "lineItems"],
    additionalProperties: false,
  },
} as const;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { fileBase64, mediaType } = await req.json();
    if (!fileBase64 || !mediaType) {
      return new Response(JSON.stringify({ error: "fileBase64 and mediaType are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const client = new Anthropic();

    const fileBlock = mediaType === "application/pdf"
      ? { type: "document" as const, source: { type: "base64" as const, media_type: mediaType, data: fileBase64 } }
      : { type: "image" as const, source: { type: "base64" as const, media_type: mediaType, data: fileBase64 } };

    const response = await client.messages.create({
      model: "claude-opus-5",
      max_tokens: 4096,
      output_config: { effort: "low" },
      tools: [EXTRACT_TOOL],
      tool_choice: { type: "tool", name: "extract_invoice" },
      messages: [
        {
          role: "user",
          content: [
            fileBlock,
            {
              type: "text",
              text: [
                "This is a truck/trailer maintenance invoice or receipt for a fleet company (CLG Transportation).",
                "Extract the structured fields via the extract_invoice tool. Fixed category list each line item must",
                "choose from:", CATEGORIES.join(", ") + ".",
                "If a field truly isn't present on the document, use null rather than guessing a specific value —",
                "except lineItems fields, which are always required. In vendorDetails, fill a field only from text",
                "printed on the document (letterhead, remit-to, footer); otherwise null.",
              ].join(" "),
            },
          ],
        },
      ],
    });

    const toolUse = response.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === "extract_invoice",
    );

    if (!toolUse) {
      return new Response(JSON.stringify({ error: "Could not extract structured data from this file." }), {
        status: 422,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify(toolUse.input), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("scan-invoice error:", err);
    const message = err instanceof Anthropic.APIError ? err.message : "Unexpected error scanning invoice";
    const status = err instanceof Anthropic.APIError ? err.status ?? 500 : 500;
    return new Response(JSON.stringify({ error: message }), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
