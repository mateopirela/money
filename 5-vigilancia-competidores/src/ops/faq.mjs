// Respuestas fijas a preguntas sobre el producto. Claude elige cuál; nunca redacta lo que recibe el cliente.
export const FAQ = {
  what_is_it: "Every Monday we email you what changed at the competitors you picked: prices, new and removed products, stock, new ads, and complaints in their recent reviews. We add a short list of what to do about it.",
  data_sources: "We only use public information: the competitor's online store, the public ad libraries from Meta and Google, and public Trustpilot reviews. We don't need access to your store, and we never see private data such as sales or ad spend.",
  data_limits: "Ad libraries only show us part of a large advertiser's ads, so for big brands you'll see something like \"30+\" instead of an exact total. When we can't read a source one week, the report says so.",
  schedule: "Reports go out on Mondays. If we can't read one of your competitors that day, we try again and send the report the next day with any gap clearly marked.",
  pricing: "Your first report and the one on the following Monday are free, with no card needed. After that it's $199 a month for up to 5 competitors.",
  how_many_rivals: "You can follow up to 5 competitors. You can change the list whenever you like from your account page, and the new list applies from your next report.",
  non_shopify: "Reports work best for competitors on Shopify, because we can read their public product catalog. For other stores we can often still cover ads and reviews, and the report tells you what we couldn't read.",
  report_missing: "Reports go out on Mondays, and sometimes on Tuesday if a source was down. Please check your spam folder first. Your account page shows the current state of your plan.",
};
export const FAQ_IDS = Object.keys(FAQ);
