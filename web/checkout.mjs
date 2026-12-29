// Paddle.js opens the server-created _ptxn on this dedicated page.
// Never unlock features from a browser event or redirect.
const message = document.querySelector("#message");
try {
  const {mode,token} = document.body.dataset;
  if(mode==="sandbox") window.Paddle.Environment.set("sandbox");
  window.Paddle.Initialize({
    token,
    eventCallback(event){
      if(event.name==="checkout.completed"){
        message.textContent="Checkout completed. Return to ChurnIQ and refresh your plan after the provider confirms it.";
      } else if(event.name==="checkout.error"){
        message.textContent="Checkout could not finish. Return to the app to check your subscription.";
      } else if(event.name==="checkout.closed"){
        message.textContent="Checkout closed. Check your subscription in ChurnIQ.";
      }
    }
  });
  message.textContent=mode==="sandbox"?"Test mode · No real charge":"$19 USD per month, plus any taxes shown at checkout.";
} catch {
  message.textContent="Checkout couldn't open. Return to ChurnIQ and try again.";
}
