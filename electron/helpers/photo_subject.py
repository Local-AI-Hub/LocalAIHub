"""Run an existing local U-2-Net ONNX model on CPU. Inputs are raw sRGB pixels."""
import sys
import numpy as np
import onnxruntime as ort
from PIL import Image

def main():
    model, source, destination, width, height = sys.argv[1:]
    width, height = int(width), int(height)
    image = Image.frombytes("RGBA", (width, height), open(source, "rb").read()).convert("RGB")
    tensor = np.asarray(image.resize((320, 320), Image.Resampling.LANCZOS), dtype=np.float32)
    tensor /= max(float(tensor.max()), 1.0)
    tensor = (tensor - np.array([0.485, 0.456, 0.406], np.float32)) / np.array([0.229, 0.224, 0.225], np.float32)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(model, sess_options=options, providers=["CPUExecutionProvider"])
    input_data = np.ascontiguousarray(tensor.transpose(2, 0, 1)[None])
    prediction = session.run([session.get_outputs()[0].name], {session.get_inputs()[0].name: input_data})[0][0, 0]
    span = float(prediction.max() - prediction.min())
    if span < 1e-6:
        raise ValueError("No subject found")
    gray = np.rint((prediction-prediction.min()) * (255.0/span)).clip(0,255).astype(np.uint8)
    mask = Image.fromarray(gray).resize((width, height), Image.Resampling.BILINEAR)
    with open(destination, "wb") as out:
        out.write(mask.tobytes())

if __name__ == "__main__":
    main()
