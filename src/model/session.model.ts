import { model, Schema } from 'mongoose'

const sessionSchema = new Schema({
    userId: {
        type: Schema.Types.ObjectId,
        required: true
    },
    createAT:{
        type: Date,
        default: Date.now,
        expires: 3600
    }
}, {
    strict: 'throw',
    versionKey: false
})

const Session = model('Session', sessionSchema)
export default Session