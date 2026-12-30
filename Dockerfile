# Node + ffmpeg + whisper.cpp (transcrição de áudio no próprio servidor, sem custo por uso)
FROM alpine:3.20 AS whisper
RUN apk add --no-cache build-base cmake git
RUN git clone --depth 1 --branch v1.7.6 https://github.com/ggml-org/whisper.cpp /w \
 && cmake -S /w -B /w/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
 && cmake --build /w/build -j2 --target whisper-cli

FROM node:20-alpine
RUN apk add --no-cache ffmpeg libstdc++ libgomp
COPY --from=whisper /w/build/bin/whisper-cli /usr/local/bin/whisper-cli
WORKDIR /app
CMD ["node", "server.js"]
