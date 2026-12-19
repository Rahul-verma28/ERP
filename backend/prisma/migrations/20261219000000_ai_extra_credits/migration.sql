-- Extra AI credits (bought or given in the Console): the plan's part of each wallet
ALTER TABLE "usage_wallets" ADD COLUMN "base_allowance" INTEGER;
