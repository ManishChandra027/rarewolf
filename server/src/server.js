import "dotenv/config";

import app from "./app.js";
import connectDb from "./db/index.js";
import { validateEnvironment } from "./config/env.js";
import { logInfo, logServiceError, writeLog } from "./utils/logger.js";
import mongoose from "mongoose";
import { expireStaleRazorpayOrders } from "./services/order.service.js";
import { orderEvents, sendOrderNotification } from "./services/orderEmail.service.js";

const startServer = async () => {
    let config;
    try {
        config = validateEnvironment();
    } catch (error) {
        writeLog("error", "server.invalid_configuration", { configurationError: error.message });
        process.exitCode = 1;
        return;
    }
    const { port } = config;
    await connectDb();
    orderEvents.on("transition", sendOrderNotification);

    // const server = app.listen(port, () => logInfo("server.listening", { port }));

    // const shutdown = (signal) => {
    //     logInfo("server.shutdown_started", { signal });
    //     server.close(() => process.exit(0));
    //     setTimeout(() => process.exit(1), 10_000).unref();
    // };

    // process.once("SIGINT", () => shutdown("SIGINT"));
    // process.once("SIGTERM", () => shutdown("SIGTERM"));
    const server = app.listen(port, () => {
        logInfo("server.listening", { port });
    });

    const runPaymentMaintenance = () => {
        expireStaleRazorpayOrders().catch((error) => logServiceError("razorpay.expiration_failed", error));
    };
    const paymentMaintenanceTimer = setInterval(runPaymentMaintenance, 60_000);
    paymentMaintenanceTimer.unref();
    runPaymentMaintenance();

    const shutdown = (signal) => {
        logInfo("server.shutdown_started", { signal });
        clearInterval(paymentMaintenanceTimer);

        server.close(async () => {
            try {
                await mongoose.connection.close();

                logInfo("server.shutdown_completed", { signal });
                process.exit(0);
            } catch (error) {
                logServiceError("server.shutdown_failed", error);
                process.exit(1);
            }
        });

        setTimeout(() => process.exit(1), 10_000).unref();
    };

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
};

startServer().catch((error) => {
    logServiceError("server.start_failed", error);
    process.exitCode = 1;
});
