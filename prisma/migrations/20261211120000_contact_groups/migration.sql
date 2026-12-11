ALTER TABLE "CampaignRecipient" ADD COLUMN "variables" JSONB;

CREATE TABLE "ContactGroup" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "contactCount" INTEGER NOT NULL DEFAULT 0,
    "invalidCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,

    CONSTRAINT "ContactGroup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ContactGroupContact" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "variables" JSONB,
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactGroupContact_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CampaignContactGroup" (
    "campaignId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,

    CONSTRAINT "CampaignContactGroup_pkey" PRIMARY KEY ("campaignId", "groupId")
);

CREATE UNIQUE INDEX "ContactGroupContact_groupId_phone_key" ON "ContactGroupContact"("groupId", "phone");
CREATE INDEX "ContactGroupContact_groupId_idx" ON "ContactGroupContact"("groupId");
CREATE INDEX "ContactGroup_organizationId_createdAt_idx" ON "ContactGroup"("organizationId", "createdAt" DESC);
CREATE INDEX "ContactGroup_uploadedById_idx" ON "ContactGroup"("uploadedById");
CREATE INDEX "CampaignContactGroup_groupId_idx" ON "CampaignContactGroup"("groupId");

ALTER TABLE "ContactGroup" ADD CONSTRAINT "ContactGroup_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContactGroup" ADD CONSTRAINT "ContactGroup_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContactGroupContact" ADD CONSTRAINT "ContactGroupContact_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ContactGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CampaignContactGroup" ADD CONSTRAINT "CampaignContactGroup_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CampaignContactGroup" ADD CONSTRAINT "CampaignContactGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ContactGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
