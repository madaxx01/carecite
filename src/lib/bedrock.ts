import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

const DEFAULT_MODEL_ID = "us.amazon.nova-2-lite-v1:0";

export function getBedrockModelId(): string {
  return (
    process.env.BEDROCK_MODEL_ID ||
    process.env.AI_MODEL_ID ||
    DEFAULT_MODEL_ID
  );
}

export function getBedrockModel() {
  const region =
    process.env.BEDROCK_REGION || process.env.AWS_REGION || "us-east-1";
  const bedrock = createAmazonBedrock({
    region,
    credentialProvider: fromNodeProviderChain(),
  });
  return bedrock(getBedrockModelId());
}
