# ============================================
#             production
# ============================================
# Vite bakes these into the JS bundle at image build time — they are NOT
# read at container runtime. Pass them as docker build-args (see compose).

FROM node:18-alpine

WORKDIR /app

ARG VITE_API_URL

ENV VITE_API_URL=$VITE_API_URL

COPY package*.json ./

RUN npm install

COPY . .

RUN test -n "$VITE_API_URL" || (echo "ERROR: VITE_API_URL build-arg is required" && exit 1)

RUN npm run build

RUN npm install -g serve

EXPOSE 3000

CMD ["serve", "-s", "dist", "-l", "3000"]
