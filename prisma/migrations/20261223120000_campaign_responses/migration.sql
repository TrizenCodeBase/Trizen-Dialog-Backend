CREATE TYPE "CampaignResponseCategory" AS ENUM (
    'INTERESTED',
    'NOT_INTERESTED',
    'CONTACT_REQUESTED',
    'PRICING_INQUIRY',
    'GENERAL_REPLY',
    'UNCLASSIFIED'
);

ALTER TABLE "Message"
ADD COLUMN "contactName" TEXT,
ADD COLUMN "contextMetaMessageId" TEXT,
ADD COLUMN "replyType" TEXT,
ADD COLUMN "replyPayload" TEXT,
ADD COLUMN "responseCategory" "CampaignResponseCategory",
ADD COLUMN "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "Message" SET "occurredAt" = "createdAt";

CREATE INDEX "Message_contextMetaMessageId_idx" ON "Message"("contextMetaMessageId");
CREATE INDEX "Message_organizationId_direction_occurredAt_idx"
ON "Message"("organizationId", "direction", "occurredAt" DESC);

CREATE TABLE "CampaignResponse" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "campaignRecipientId" TEXT NOT NULL,
    "inboundMessageId" TEXT NOT NULL,
    "outboundMessageId" TEXT,
    "contextMetaMessageId" TEXT,
    "category" "CampaignResponseCategory" NOT NULL,
    "replyType" TEXT,
    "replyPayload" TEXT,
    "replyText" TEXT,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignResponse_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CampaignReplyMapping" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "replyText" TEXT,
    "category" "CampaignResponseCategory" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CampaignReplyMapping_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CampaignResponse_inboundMessageId_key"
ON "CampaignResponse"("inboundMessageId");
CREATE INDEX "CampaignResponse_organizationId_campaignId_receivedAt_idx"
ON "CampaignResponse"("organizationId", "campaignId", "receivedAt" DESC);
CREATE INDEX "CampaignResponse_organizationId_campaignRecipientId_receivedAt_idx"
ON "CampaignResponse"("organizationId", "campaignRecipientId", "receivedAt" DESC);
CREATE INDEX "CampaignResponse_organizationId_category_receivedAt_idx"
ON "CampaignResponse"("organizationId", "category", "receivedAt" DESC);
CREATE INDEX "CampaignResponse_contextMetaMessageId_idx"
ON "CampaignResponse"("contextMetaMessageId");
CREATE UNIQUE INDEX "CampaignReplyMapping_organizationId_templateName_language_payload_key"
ON "CampaignReplyMapping"("organizationId", "templateName", "language", "payload");
CREATE INDEX "CampaignReplyMapping_organizationId_templateName_language_idx"
ON "CampaignReplyMapping"("organizationId", "templateName", "language");
CREATE INDEX "CampaignRecipient_messageId_idx" ON "CampaignRecipient"("messageId");

ALTER TABLE "CampaignResponse"
ADD CONSTRAINT "CampaignResponse_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CampaignResponse"
ADD CONSTRAINT "CampaignResponse_campaignId_fkey"
FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CampaignResponse"
ADD CONSTRAINT "CampaignResponse_campaignRecipientId_fkey"
FOREIGN KEY ("campaignRecipientId") REFERENCES "CampaignRecipient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CampaignResponse"
ADD CONSTRAINT "CampaignResponse_inboundMessageId_fkey"
FOREIGN KEY ("inboundMessageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CampaignResponse"
ADD CONSTRAINT "CampaignResponse_outboundMessageId_fkey"
FOREIGN KEY ("outboundMessageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CampaignReplyMapping"
ADD CONSTRAINT "CampaignReplyMapping_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
