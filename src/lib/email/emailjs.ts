import "server-only";

export type EmailJsNotificationStatus =
  | "sent"
  | "not_configured"
  | "invalid_test_recipient"
  | "failed";

type EmailJsTemplateParams = {
  subject: string;
  title: string;
  message: string;
  action_url?: string;
  action_label?: string;
  notification_type?: string;
};

/**
 * Sends a predefined EmailJS template from the server only.
 *
 * During the synthetic-data stage, all messages are routed to one explicitly
 * configured test mailbox. Synthetic addresses in the database use .invalid
 * and must never be treated as deliverable recipients.
 */
export async function sendEmailJsTestNotification(
  params: EmailJsTemplateParams,
): Promise<EmailJsNotificationStatus> {
  const serviceId = process.env.EMAILJS_SERVICE_ID?.trim();
  const templateId = process.env.EMAILJS_TEMPLATE_ID?.trim();
  const publicKey = process.env.EMAILJS_PUBLIC_KEY?.trim();
  const privateKey = process.env.EMAILJS_PRIVATE_KEY?.trim();
  const testRecipient = process.env.EMAILJS_TEST_RECIPIENT?.trim();

  if (!serviceId || !templateId || !publicKey || !privateKey || !testRecipient) {
    return "not_configured";
  }

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailPattern.test(testRecipient)) {
    return "invalid_test_recipient";
  }

  const baseUrl = (
    process.env.APP_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://resiliaunt.onrender.com"
  ).replace(/\/$/, "");

  const templateParams = {
    to_email: testRecipient,
    to_name: "Equipo de pruebas ResiliaUNT",
    subject: params.subject,
    title: params.title,
    message: params.message,
    action_url: params.action_url || baseUrl,
    action_label: params.action_label || "Ingresar a ResiliaUNT",
    notification_type: params.notification_type || "Aviso de seguimiento",
    app_name: "ResiliaUNT",
  };

  try {
    const response = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({
        service_id: serviceId,
        template_id: templateId,
        user_id: publicKey,
        accessToken: privateKey,
        template_params: templateParams,
      }),
    });

    if (!response.ok) {
      // EmailJS returns a short text error (for example, missing parameter or
      // an invalid recipient). Log only that provider diagnostic, never the
      // recipient, template variables, private key, or message content.
      const providerError = (await response.text().catch(() => "")).slice(0, 400);
      console.error("[emailjs] Notification delivery failed:", {
        status: response.status,
        reason: providerError || "No response body",
      });
      return "failed";
    }

    return "sent";
  } catch (error) {
    console.error(
      "[emailjs] Notification request failed:",
      error instanceof Error ? error.name : "unknown_error",
    );
    return "failed";
  }
}
