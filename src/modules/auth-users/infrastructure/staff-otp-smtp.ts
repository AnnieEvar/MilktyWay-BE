import nodemailer from "nodemailer";
import type { Config } from "../../../config/env.js";
import type { StaffResetDelivery } from "../application/ports/security.js";

type StaffSmtp = NonNullable<Config["staffSmtp"]>;

export function createStaffSmtpTransport(config: StaffSmtp) {
  const secure = config.port === 465;
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure,
    requireTLS: !secure,
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 8_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

export function createStaffSmtpDelivery(config: StaffSmtp) {
  const transport = createStaffSmtpTransport(config);
  const expiry = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    dateStyle: "short",
    timeStyle: "medium",
  });
  return async ({ email, code, expiresAt }: StaffResetDelivery) => {
    await transport.sendMail({
      from: { name: "MilktyWay", address: config.username },
      to: { name: "", address: email },
      subject: "Mã khôi phục mật khẩu MilktyWay",
      text: [
        `Mã khôi phục mật khẩu của bạn là ${code}.`,
        `Mã hết hạn lúc ${expiry.format(expiresAt)} (giờ Việt Nam).`,
        "Nếu bạn không yêu cầu khôi phục mật khẩu, bạn có thể bỏ qua email này.",
      ].join("\n"),
    });
  };
}
