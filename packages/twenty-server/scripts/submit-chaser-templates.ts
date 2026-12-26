// Submits the chaser templates to a Meta WhatsApp account and prints where each
// one stands. Templates that already exist there are only reported.
//
// Run: npx tsx scripts/submit-chaser-templates.ts [--status]
// Env: FACEBOOK_WHATSAPP_ASSET_ID, FACEBOOK_WHATSAPP_API_TOKEN (read from .env)

import { config } from 'dotenv';

import { CHASER_TEMPLATES } from '../src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-template.const';

config({ path: '.env' });

const GRAPH_URL = `https://graph.facebook.com/v27.0/${process.env.FACEBOOK_WHATSAPP_ASSET_ID}/message_templates`;
const headers = {
  Authorization: `Bearer ${process.env.FACEBOOK_WHATSAPP_API_TOKEN}`,
  'Content-Type': 'application/json',
};

type TemplateRow = { name: string; status: string; category: string };
type GraphResponse = {
  data?: TemplateRow[];
  error?: { message: string; error_user_msg?: string };
};

const main = async () => {
  for (const { name, body, example } of Object.values(CHASER_TEMPLATES)) {
    const found = (await (
      await fetch(
        `${GRAPH_URL}?name=${name}&fields=name,status,category,rejected_reason`,
        { headers },
      )
    ).json()) as GraphResponse;

    if (found.error) {
      throw new Error(found.error.message);
    }

    // Meta matches part of a name
    const existing = found.data?.find((template) => template.name === name);

    if (existing || process.argv.includes('--status')) {
      console.log(name, existing ?? 'not submitted');
      continue;
    }

    const response = await fetch(GRAPH_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name,
        language: 'en',
        category: 'UTILITY',
        components: [
          { type: 'BODY', text: body, example: { body_text: [example] } },
        ],
      }),
    });

    console.log(name, 'submitted:', await response.json());
  }
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
