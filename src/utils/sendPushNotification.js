import axios from "axios";

export const sendPushNotification = async (
  expoPushToken,
  title,
  body,
  data = {}
) => {
  try {
    const response = await axios.post(
      "https://exp.host/--/api/v2/push/send",
      {
        to: expoPushToken,
        sound: "default",
        title,
        body,
        data,
      },
      {
        headers: {
          Accept: "application/json",
          "Accept-Encoding": "gzip, deflate",
          "Content-Type": "application/json",
        },
      }
    );

    console.log("Notification sent:", response.data);
    return response.data;
  } catch (error) {
    console.error("Notification Error:");
    console.error(error.response?.data || error.message);

    throw error;
  }
};