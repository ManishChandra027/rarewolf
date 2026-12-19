import mongoose from "mongoose";
import { logInfo, logServiceError } from "../utils/logger.js";

export let standalone = false;

const connectDb = async () => {
    try {
        const connectionString = new URL(process.env.MONGO_URL);
        const connectionInstance = await mongoose.connect(
            connectionString.toString()
        );
        const topology = await connectionInstance.connection.db.admin().command({ hello: 1 });
        standalone = !topology.setName && topology.msg !== "isdbgrid" && !topology.serviceId;

        logInfo("database.connected", {
            databaseHost: connectionInstance.connection.host,
            standalone,
        });

        return connectionInstance;
    } catch (error) {
        logServiceError("database.connection_failed", error);
        throw error;
    }
};

export default connectDb;
