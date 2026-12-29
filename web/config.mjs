// Public, non-sensitive display settings. Prices and entitlements live on the server.
export const currencies = ["USD","EGP","EUR","GBP","SEK","AED","SAR"];
export const formatMoney = (amount,code) => new Intl.NumberFormat("en-US",{
  style:"currency",currency:code,maximumFractionDigits:0,minimumFractionDigits:0
}).format(amount);
