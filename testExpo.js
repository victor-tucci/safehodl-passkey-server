const response = await fetch("https://exp.host/--/api/v2/push/send", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    to: "ExponentPushToken[jSqEiNGzo_NX4ftM522rn7]",
    title: "Test",
    body: "Hello from fetch()",
  }),
});

const result = await response.text();
console.log(result);