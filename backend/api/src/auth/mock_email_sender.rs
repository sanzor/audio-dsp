use super::email_sender::EmailSender;
use tracing::{debug, info};

pub struct MockEmailSender;

#[async_trait::async_trait]
impl EmailSender for MockEmailSender {
    async fn send_email(&self, to: &str, subject: &str, body: &str) -> Result<(), String> {
        // Bodies carry verification/invite tokens: keep them out of INFO logs.
        // Locally, `RUST_LOG=api::auth::mock_email_sender=debug` shows them.
        info!(to, subject, "mock email sent");
        debug!(to, body, "mock email body");
        Ok(())
    }
}
