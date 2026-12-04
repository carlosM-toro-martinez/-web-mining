-- AlterTable
ALTER TABLE "User" ADD COLUMN     "superiorId" INTEGER;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_superiorId_fkey" FOREIGN KEY ("superiorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
