import { Schema, model } from "mongoose";

const schema = new Schema({
    _id: String,
    enabled: { type: Boolean, required: true },
});

export default model("OrderEmailSettings", schema);
